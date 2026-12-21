import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Camera,
  CameraOff,
  Orbit,
  Plus,
  Power,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildHologramModel,
  HOLOGRAM_PRESETS,
  type BuiltHologram,
  type HologramPresetId,
} from '../../services/spatial/hologramModels';
import {
  detectSpatialCapabilities,
  type SpatialCapabilities,
} from '../../services/spatial/arCapabilities';
import {
  spatialStore,
  type ArPlacedObject,
  type SpatialState,
} from '../../services/spatial/spatialStore';

interface ARViewportProps {
  spatial: SpatialState;
  cameraStream: MediaStream | null;
  cameraActive: boolean;
  onStartCamera: () => Promise<void> | void;
  onStopCamera: () => void;
  onBackToHologram: () => void;
  onEmergencyShutdown: () => void;
  onClose: () => void;
  embedded?: boolean;
}

export const ARViewport: React.FC<ARViewportProps> = ({
  spatial,
  cameraStream,
  cameraActive,
  onStartCamera,
  onStopCamera,
  onBackToHologram,
  onEmergencyShutdown,
  onClose,
  embedded = false,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasHostRef = useRef<HTMLDivElement>(null);

  const [caps, setCaps] = useState<SpatialCapabilities | null>(null);
  const [xrActive, setXrActive] = useState(false);
  const [xrError, setXrError] = useState<string | null>(null);
  const [selectedArId, setSelectedArId] = useState<string | null>(null);
  const [spawnPreset, setSpawnPreset] = useState<HologramPresetId>(spatial.object.preset);

  const xrSessionRef = useRef<XRSession | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const placedGroupsRef = useRef<Map<string, BuiltHologram>>(new Map());
  const arObjectsRef = useRef<ArPlacedObject[]>(spatial.arObjects);
  arObjectsRef.current = spatial.arObjects;
  const selectedIdRef = useRef<string | null>(selectedArId);
  selectedIdRef.current = selectedArId;

  // Probe real WebXR / camera / WebGL capabilities once
  useEffect(() => {
    let alive = true;
    void detectSpatialCapabilities().then((report) => {
      if (alive) setCaps(report);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Attach shared visionOrchestrator MediaStream to background video (zero duplicate getUserMedia)
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (cameraStream && !xrActive) {
      if (v.srcObject !== cameraStream) {
        v.srcObject = cameraStream;
      }
      void v.play().catch(() => {
        // Autoplay wait for gesture
      });
    } else {
      v.srcObject = null;
    }
  }, [cameraStream, xrActive]);

  // Seed one object automatically on entering AR if none exist yet
  useEffect(() => {
    if (spatial.arObjects.length === 0) {
      const preset = spatial.object.preset;
      const meta = HOLOGRAM_PRESETS.find((p) => p.id === preset);
      const created = spatialStore.addArObject({
        preset,
        label: meta?.label || preset,
        pos: [0, 0, -3.2],
        rotY: 0,
        rotX: 0,
        scale: 0.72,
        source: xrActive ? 'webxr_hit_test' : 'camera_overlay',
      });
      setSelectedArId(created.id);
    } else if (!selectedArId) {
      setSelectedArId(spatial.arObjects[spatial.arObjects.length - 1].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Transparent Three.js scene overlaid on camera stream (or driving WebXR session)
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    const width = Math.max(host.clientWidth, 320);
    const height = Math.max(host.clientHeight, 240);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, width / height, 0.05, 80);
    camera.position.set(0, 0.25, 1.4);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.xr.enabled = true;
    host.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const ambient = new THREE.AmbientLight(0xffffff, 0.75);
    const dir = new THREE.DirectionalLight(0xffffff, 1.4);
    dir.position.set(2.5, 4.0, 3.0);
    const rim = new THREE.PointLight(0xef4444, 10, 14, 1.6);
    rim.position.set(-2.2, 1.4, -1.2);
    scene.add(ambient, dir, rim);

    // Subtle ground reticle (active in WebXR hit-test or as visual horizon reference)
    const reticleGeo = new THREE.RingGeometry(0.18, 0.22, 32);
    reticleGeo.rotateX(-Math.PI / 2);
    const reticleMat = new THREE.MeshBasicMaterial({
      color: 0xef4444,
      transparent: true,
      opacity: 0.7,
      side: THREE.DoubleSide,
    });
    const reticle = new THREE.Mesh(reticleGeo, reticleMat);
    reticle.visible = false;
    reticle.matrixAutoUpdate = false;
    scene.add(reticle);

    const worldRoot = new THREE.Group();
    scene.add(worldRoot);

    const placedMap = placedGroupsRef.current;
    placedMap.clear();

    const syncPlacedObjects = () => {
      const list = arObjectsRef.current;
      const aliveIds = new Set(list.map((o) => o.id));

      for (const [id, built] of placedMap.entries()) {
        if (!aliveIds.has(id)) {
          worldRoot.remove(built.group);
          built.dispose();
          placedMap.delete(id);
        }
      }

      for (const item of list) {
        let built = placedMap.get(item.id);
        if (!built) {
          const presetToBuild: HologramPresetId =
            item.preset === 'custom_gltf' ? 'human_brain' : item.preset;
          built = buildHologramModel(presetToBuild);
          built.applyStyle({
            materialMode: spatial.settings.materialMode,
            crimsonIntensity: spatial.settings.crimsonIntensity,
            brightness: spatial.settings.hologramBrightness,
          });
          worldRoot.add(built.group);
          placedMap.set(item.id, built);
        }
        built.group.position.set(item.pos[0], item.pos[1], item.pos[2]);
        built.group.rotation.set(item.rotX, item.rotY, 0);
        built.group.scale.setScalar(item.scale);
      }
    };

    // Drag-to-reposition active AR object on camera overlay
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    const onPointerDown = (e: PointerEvent) => {
      if (xrSessionRef.current) return;
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging || xrSessionRef.current) return;
      const sel = selectedIdRef.current;
      if (!sel) return;
      const target = arObjectsRef.current.find((o) => o.id === sel);
      if (!target) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (e.shiftKey) {
        spatialStore.updateArObject(sel, {
          rotY: target.rotY + dx * 0.012,
          rotX: Math.max(-1.2, Math.min(1.2, target.rotX + dy * 0.01)),
        });
      } else {
        spatialStore.updateArObject(sel, {
          pos: [
            target.pos[0] + dx * 0.0085,
            target.pos[1] - dy * 0.0085,
            target.pos[2],
          ],
        });
      }
    };
    const onPointerUp = () => {
      dragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      if (xrSessionRef.current) return;
      const sel = selectedIdRef.current;
      if (!sel) return;
      const target = arObjectsRef.current.find((o) => o.id === sel);
      if (!target) return;
      e.preventDefault();
      spatialStore.updateArObject(sel, {
        scale: target.scale - e.deltaY * 0.0008,
      });
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r || r.width <= 0 || r.height <= 0 || renderer.xr.isPresenting) return;
      camera.aspect = r.width / r.height;
      camera.updateProjectionMatrix();
      renderer.setSize(r.width, r.height);
    });
    ro.observe(host);

    const clock = new THREE.Clock();
    renderer.setAnimationLoop(() => {
      const dt = Math.min(0.05, clock.getDelta());
      const elapsed = clock.elapsedTime;
      syncPlacedObjects();
      for (const built of placedMap.values()) {
        built.update(elapsed, dt, 0);
      }
      renderer.render(scene, camera);
    });

    return () => {
      renderer.setAnimationLoop(null);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      if (xrSessionRef.current) {
        void xrSessionRef.current.end().catch(() => {});
        xrSessionRef.current = null;
      }
      for (const built of placedMap.values()) {
        worldRoot.remove(built.group);
        built.dispose();
      }
      placedMap.clear();
      reticleGeo.dispose();
      reticleMat.dispose();
      renderer.dispose();
      rendererRef.current = null;
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, [spatial.settings.materialMode, spatial.settings.crimsonIntensity, spatial.settings.hologramBrightness]);

  const startWebXrSession = async () => {
    setXrError(null);
    const nav = navigator as Navigator & {
      xr?: {
        requestSession: (mode: string, opts?: Record<string, unknown>) => Promise<XRSession>;
      };
    };
    const renderer = rendererRef.current;
    if (!nav.xr || !renderer) {
      setXrError('WebXR immersive-ar is not supported by this browser/device.');
      return;
    }
    try {
      const session = await nav.xr.requestSession('immersive-ar', {
        requiredFeatures: ['local-floor'],
        optionalFeatures: ['hit-test', 'anchors'],
      });
      xrSessionRef.current = session;
      renderer.xr.setReferenceSpaceType('local-floor');
      await renderer.xr.setSession(session);
      setXrActive(true);
      session.addEventListener('end', () => {
        xrSessionRef.current = null;
        setXrActive(false);
      });
    } catch (err) {
      setXrError(
        err instanceof Error
          ? `Could not start WebXR AR: ${err.message}`
          : 'WebXR session declined or unavailable on this hardware.',
      );
    }
  };

  const stopWebXrSession = async () => {
    if (xrSessionRef.current) {
      try {
        await xrSessionRef.current.end();
      } catch {
        // ignore
      }
      xrSessionRef.current = null;
    }
    setXrActive(false);
  };

  const handlePlaceObject = () => {
    const meta = HOLOGRAM_PRESETS.find((p) => p.id === spawnPreset);
    const offset = (spatial.arObjects.length % 5) * 0.55 - 0.55;
    const created = spatialStore.addArObject({
      preset: spawnPreset,
      label: meta?.label || spawnPreset,
      pos: [offset, 0, -3.2],
      rotY: 0,
      rotX: 0,
      scale: 0.72,
      source: xrActive ? 'webxr_hit_test' : 'camera_overlay',
    });
    setSelectedArId(created.id);
    spatialStore.setNotice(`Placed ${meta?.label || spawnPreset} in AR`);
  };

  const selectedObj = spatial.arObjects.find((o) => o.id === selectedArId) ?? null;

  return (
    <div className={embedded ? 'relative h-full w-full overflow-hidden bg-[#050507] text-zinc-100 select-none' : 'fixed inset-0 z-40 overflow-hidden bg-[#050507] text-zinc-100 select-none'}>
      {/* Live Camera Feed Layer (only active when user enables camera) */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 h-full w-full object-cover ${cameraActive && !xrActive ? 'opacity-100' : 'opacity-0'}`}
      />

      {/* Fallback backdrop when camera is off */}
      {(!cameraActive || xrActive) && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-[#060609]">
          <div className="text-center">
            <CameraOff className="mx-auto mb-2 h-8 w-8 text-red-500/70" />
            <div className="text-xs font-medium tracking-wider text-zinc-300 uppercase">
              {xrActive ? 'WebXR Session Active' : 'Camera Preview Off'}
            </div>
            <p className="mt-1 max-w-sm text-[11px] text-zinc-500">
              {xrActive
                ? 'Rendering objects inside your headset or ARCore/ARKit WebXR session.'
                : 'Enable the camera to preview placed 3D objects over your real environment. Camera overlay mode does not provide room-scale SLAM tracking.'}
            </p>
          </div>
        </div>
      )}

      {/* Transparent 3D Object Overlay */}
      <div ref={canvasHostRef} className="absolute inset-0 z-10 h-full w-full cursor-move" />

      {/* Top Honest Mode Distinction Header */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
        <div className="pointer-events-auto flex flex-col gap-0.5 rounded-lg border border-red-500/35 bg-[#08080c]/94 px-3 py-1.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold tracking-[0.16em] text-zinc-100 uppercase">
              {xrActive ? 'WebXR Immersive AR' : 'Camera-Based AR Overlay'}
            </span>
            <span className="rounded border border-red-500/30 bg-red-950/50 px-1.5 py-0.5 font-mono text-[9px] text-red-200">
              {xrActive ? 'TRACKED' : 'NO SLAM'}
            </span>
          </div>
          <span className="text-[10px] text-zinc-400">
            {xrActive
              ? 'Full WebXR immersive-ar session running with real floor reference.'
              : caps?.webxrImmersiveArSupported
                ? 'Drag to move · Shift+Drag rotate · Scroll scale. WebXR is supported on this device.'
                : 'Overlay only (no physical surface anchors or room-scale tracking on this browser).'}
          </span>
        </div>

        <div className="pointer-events-auto flex items-center gap-1.5">
          {caps?.webxrImmersiveArSupported && (
            <button
              type="button"
              onClick={() => void (xrActive ? stopWebXrSession() : startWebXrSession())}
              className="rounded-lg border border-red-500/50 bg-red-950/70 px-2.5 py-1.5 text-[11px] font-medium text-red-100 hover:bg-red-900/80"
            >
              {xrActive ? 'Exit WebXR' : 'Enter WebXR AR'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void (cameraActive ? onStopCamera() : onStartCamera())}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] ${
              cameraActive
                ? 'border-red-500/55 bg-red-950/60 text-red-100'
                : 'border-zinc-700 bg-[#08080c]/92 text-zinc-200 hover:border-red-500/45'
            }`}
          >
            {cameraActive ? <CameraOff className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
            <span>{cameraActive ? 'Stop Camera' : 'Enable Camera'}</span>
          </button>
          <button
            type="button"
            onClick={onBackToHologram}
            className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-[#08080c]/92 px-2.5 py-1.5 text-[11px] text-zinc-200 hover:border-red-500/40"
          >
            <Orbit className="h-3.5 w-3.5 text-red-400" />
            <span>Hologram</span>
          </button>
          <button
            type="button"
            onClick={onEmergencyShutdown}
            className="flex items-center gap-1 rounded-lg border border-red-600/50 bg-red-950/65 px-2.5 py-1.5 text-[11px] text-red-200 hover:bg-red-900/75"
          >
            <Power className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Stop All</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-zinc-800 bg-[#08080c]/92 p-1.5 text-zinc-300 hover:border-red-500/40 hover:text-white"
            title="Exit AR Mode"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {xrError && (
        <div className="pointer-events-auto absolute left-1/2 top-16 z-30 -translate-x-1/2 rounded-lg border border-red-500/50 bg-red-950/92 px-3 py-1.5 text-[11px] text-red-100">
          {xrError}
        </div>
      )}

      {/* Placed Objects Rail (left) */}
      <div className="pointer-events-auto absolute left-4 top-20 z-30 w-56 rounded-xl border border-red-500/28 bg-[#08080c]/92 p-2.5 text-[11px]">
        <div className="mb-1.5 flex items-center justify-between border-b border-red-500/18 pb-1">
          <span className="font-semibold tracking-wider text-zinc-200 uppercase text-[10px]">
            Placed Objects ({spatial.arObjects.length})
          </span>
          <button
            type="button"
            onClick={() => {
              spatialStore.resetArObjects();
              setSelectedArId(null);
            }}
            className="text-[10px] text-red-400 hover:text-red-300"
          >
            Clear All
          </button>
        </div>
        <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
          {spatial.arObjects.length === 0 ? (
            <div className="py-2 text-[10px] text-zinc-500">No objects placed yet.</div>
          ) : (
            spatial.arObjects.map((item) => (
              <div
                key={item.id}
                className={`flex items-center justify-between rounded px-2 py-1 ${
                  selectedArId === item.id
                    ? 'bg-red-950/55 text-white'
                    : 'bg-white/[0.03] text-zinc-300 hover:bg-white/[0.06]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setSelectedArId(item.id)}
                  className="min-w-0 flex-1 truncate text-left text-[10px]"
                >
                  {item.label}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    spatialStore.removeArObject(item.id);
                    if (selectedArId === item.id) setSelectedArId(null);
                  }}
                  className="ml-1.5 text-zinc-500 hover:text-red-400"
                  title="Remove object"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))
          )}
        </div>
        {selectedObj && (
          <div className="mt-2 space-y-1.5 border-t border-red-500/18 pt-2 text-[10px] text-zinc-400">
            <div className="flex items-center gap-2">
              <span className="w-10">Scale</span>
              <input
                type="range"
                min={0.2}
                max={2.4}
                step={0.05}
                value={selectedObj.scale}
                onChange={(e) =>
                  spatialStore.updateArObject(selectedObj.id, { scale: Number(e.target.value) })
                }
                className="h-1 flex-1 accent-red-500"
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="w-10">Rotate</span>
              <input
                type="range"
                min={-3.14}
                max={3.14}
                step={0.05}
                value={selectedObj.rotY}
                onChange={(e) =>
                  spatialStore.updateArObject(selectedObj.id, { rotY: Number(e.target.value) })
                }
                className="h-1 flex-1 accent-red-500"
              />
            </div>
            <button
              type="button"
              onClick={() =>
                spatialStore.updateArObject(selectedObj.id, {
                  pos: [0, 0, -3.2],
                  rotX: 0,
                  rotY: 0,
                  scale: 0.72,
                })
              }
              className="flex w-full items-center justify-center gap-1 rounded border border-zinc-800 py-1 text-[10px] text-zinc-300 hover:border-red-500/40"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reposition Center</span>
            </button>
          </div>
        )}
      </div>

      {/* Bottom Placement Bar */}
      <div className="pointer-events-none absolute inset-x-0 bottom-3 z-30 flex justify-center px-3">
        <div className="pointer-events-auto flex items-center gap-2 rounded-xl border border-red-500/30 bg-[#08080c]/94 px-3 py-2 shadow-2xl">
          <select
            value={spawnPreset}
            onChange={(e) => setSpawnPreset(e.target.value as HologramPresetId)}
            className="rounded-lg border border-zinc-800 bg-black px-2.5 py-1 text-[11px] text-zinc-200 focus:border-red-500/50 focus:outline-none"
          >
            {HOLOGRAM_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handlePlaceObject}
            className="flex items-center gap-1 rounded-lg border border-red-500/55 bg-red-600/80 px-3 py-1 text-[11px] font-medium text-white hover:bg-red-500"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Place Object</span>
          </button>
        </div>
      </div>
    </div>
  );
};
