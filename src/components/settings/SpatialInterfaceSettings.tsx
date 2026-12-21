import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Box,
  Camera,
  CheckCircle2,
  Hand,
  Maximize2,
  Orbit,
  Power,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  detectSpatialCapabilities,
  getCapabilityBadgeInfo,
  type SpatialCapabilities,
} from '../../services/spatial/arCapabilities';
import {
  HOLOGRAM_PRESETS,
  type HologramPresetId,
} from '../../services/spatial/hologramModels';
import { suggestCalibrationFromHands } from '../../services/spatial/spatialGestureBridge';
import {
  spatialStore,
  type SpatialLightingPreset,
  type SpatialMaterialMode,
  type SpatialQuality,
  type SpatialState,
} from '../../services/spatial/spatialStore';
import {
  sphereControlService,
  type SphereControlState,
} from '../../services/spatial/sphereControlService';
import {
  faceRecognitionService,
  type StoredFaceProfileMeta,
} from '../../services/vision/FaceRecognitionService';
import { visionOrchestrator } from '../../services/vision/VisionOrchestrator';

interface SpatialInterfaceSettingsProps {
  onLaunchHologram?: () => void;
  onLaunchAr?: () => void;
  onEmergencyShutdown?: () => void;
}

export const SpatialInterfaceSettings: React.FC<SpatialInterfaceSettingsProps> = ({
  onLaunchHologram,
  onLaunchAr,
  onEmergencyShutdown,
}) => {
  const [spatial, setSpatial] = useState<SpatialState>(() => spatialStore.getState());
  const [caps, setCaps] = useState<SpatialCapabilities | null>(null);
  const [visionState, setVisionState] = useState(() => visionOrchestrator.getState());
  const [sphereCtrl, setSphereCtrl] = useState<SphereControlState>(() => sphereControlService.getState());
  const [faceProfiles, setFaceProfiles] = useState<StoredFaceProfileMeta[]>([]);
  const [faceLabelInput, setFaceLabelInput] = useState('');
  const [faceConsentChecked, setFaceConsentChecked] = useState(false);
  const [faceStatusMsg, setFaceStatusMsg] = useState<string | null>(null);
  const [calMessage, setCalMessage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const unsubSpatial = spatialStore.subscribe(setSpatial);
    const unsubVision = visionOrchestrator.subscribe(setVisionState);
    const unsubSphere = sphereControlService.subscribe(setSphereCtrl);
    let alive = true;
    void detectSpatialCapabilities().then((r) => {
      if (alive) setCaps(r);
    });
    void faceRecognitionService.ensureLoaded().then(() => {
      if (alive) setFaceProfiles(faceRecognitionService.listProfiles());
    });
    return () => {
      alive = false;
      unsubSpatial();
      unsubVision();
      unsubSphere();
    };
  }, []);

  const badge = caps ? getCapabilityBadgeInfo(caps.recommendedTier) : null;
  const s = spatial.settings;

  const handleCalibrateHand = () => {
    const hands = visionState.snapshot.hands;
    if (!hands || hands.length === 0) {
      setCalMessage(
        'No live hand detected. Enable the camera and hold one hand flat in front of the lens, then retry calibration.',
      );
      return;
    }
    const suggested = suggestCalibrationFromHands(hands);
    if (!suggested) {
      setCalMessage('Hand landmarks incomplete. Keep all five fingers visible and retry.');
      return;
    }
    spatialStore.updateCalibration(suggested);
    setCalMessage(
      `Calibrated from live MediaPipe hand (pinch ${suggested.pinchThreshold?.toFixed(2)}, span ${suggested.neutralPalmSpan?.toFixed(2)}).`,
    );
  };

  const handleUploadGltf = (file: File | null | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (
      !lower.endsWith('.glb') &&
      !lower.endsWith('.gltf') &&
      !lower.endsWith('.obj') &&
      !lower.endsWith('.stl')
    ) {
      setCalMessage('Only .glb, .gltf, .obj, and .stl 3D model files are supported.');
      return;
    }
    const url = URL.createObjectURL(file);
    spatialStore.loadCustomGltf(file.name, url);
    setCalMessage(`Loaded custom 3D model "${file.name}". Open Hologram Mode to inspect it.`);
  };

  const handleEnrollFace = async () => {
    setFaceStatusMsg(null);
    const res = await visionOrchestrator.enrollActiveFace(faceLabelInput, faceConsentChecked);
    if (!res.ok) {
      setFaceStatusMsg(res.error || 'Could not enrol face.');
      return;
    }
    setFaceProfiles(faceRecognitionService.listProfiles());
    setFaceLabelInput('');
    setFaceConsentChecked(false);
    setFaceStatusMsg(`Enrolled "${res.label}" locally using AES-GCM encryption (never uploaded).`);
  };

  const handleEmergencyStop = () => {
    sphereControlService.release();
    visionOrchestrator.stopAll();
    spatialStore.emergencyShutdown();
    onEmergencyShutdown?.();
    setCalMessage('Emergency shutdown complete: spatial mode closed, sphere control released, and camera halted.');
  };

  const handleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      setCalMessage('Fullscreen request was blocked by the browser or sandbox.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-white/[0.068] pb-5">
        <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
          Hologram &amp; AR Workspace
        </p>
        <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
          Spatial Interface
        </h2>
        <p className="mt-1.5 text-[13px] text-[#8B8B96]">
          Configure crimson holographic rendering, real GLB/GLTF models, MediaPipe hand calibration, camera selection, and WebXR / AR capabilities.
        </p>
      </div>

      {/* Mode Launch & Capability Summary */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-red-500/22 bg-[#0b0b10] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-zinc-100">
              <Orbit className="h-4 w-4 text-red-400" />
              <span>Workspace Modes</span>
            </div>
            <span className="font-mono text-[10px] uppercase text-zinc-400">
              Active: {spatial.mode}
            </span>
          </div>

          <div className="space-y-2 text-[12px]">
            <label className="flex items-center justify-between rounded-lg bg-white/[0.025] px-3 py-2">
              <span className="text-zinc-200">Hologram Mode Enabled</span>
              <input
                type="checkbox"
                checked={s.hologramEnabled}
                onChange={(e) => spatialStore.updateSettings({ hologramEnabled: e.target.checked })}
                className="accent-red-500"
              />
            </label>
            <label className="flex items-center justify-between rounded-lg bg-white/[0.025] px-3 py-2">
              <span className="text-zinc-200">AR Mode Enabled</span>
              <input
                type="checkbox"
                checked={s.arEnabled}
                onChange={(e) => spatialStore.updateSettings({ arEnabled: e.target.checked })}
                className="accent-red-500"
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              disabled={!s.hologramEnabled}
              onClick={() => {
                spatialStore.setMode('hologram');
                onLaunchHologram?.();
              }}
              className="flex items-center gap-1.5 rounded-lg border border-red-500/50 bg-red-600/80 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-red-500 disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Open Hologram</span>
            </button>
            <button
              type="button"
              disabled={!s.arEnabled}
              onClick={() => {
                spatialStore.setMode('ar');
                onLaunchAr?.();
              }}
              className="flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-950/50 px-3 py-1.5 text-[12px] text-red-100 hover:bg-red-900/60 disabled:opacity-40"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>Open AR Mode</span>
            </button>
            <button
              type="button"
              onClick={() => void handleFullscreen()}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-black/50 px-3 py-1.5 text-[12px] text-zinc-200 hover:border-red-500/40"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>Fullscreen</span>
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#0b0b10] p-4 space-y-2.5 text-[12px]">
          <div className="flex items-center justify-between">
            <span className="font-medium text-zinc-100">Detected Spatial Capabilities</span>
            {badge && (
              <span className="rounded border border-red-500/30 bg-red-950/40 px-2 py-0.5 font-mono text-[10px] text-red-200">
                {badge.title}
              </span>
            )}
          </div>
          {caps ? (
            <div className="space-y-1.5 text-[11px] text-zinc-400">
              <div className="flex justify-between">
                <span>1. Desktop Holographic Simulation</span>
                <span className={caps.webglAvailable ? 'text-zinc-100' : 'text-red-400'}>
                  {caps.webgl2Available ? 'WebGL2 Ready' : caps.webglAvailable ? 'WebGL1' : 'Unavailable'}
                </span>
              </div>
              <div className="flex justify-between">
                <span>2. Camera-Based AR Overlay (No SLAM)</span>
                <span className={caps.cameraApiAvailable ? 'text-zinc-100' : 'text-zinc-500'}>
                  {caps.cameraApiAvailable ? 'Available' : 'Unavailable'}
                </span>
              </div>
              <div className="flex justify-between">
                <span>3. Full WebXR Immersive AR</span>
                <span className={caps.webxrImmersiveArSupported ? 'text-red-300' : 'text-zinc-500'}>
                  {caps.webxrImmersiveArSupported ? 'Supported' : 'Not Supported'}
                </span>
              </div>
              <div className="truncate border-t border-white/[0.06] pt-1.5 font-mono text-[10px] text-zinc-500">
                {caps.isSoftwareGl ? 'Software WebGL · ' : 'Hardware GPU · '}
                {caps.gpuRenderer}
              </div>
            </div>
          ) : (
            <div className="text-[11px] text-zinc-500">Probing WebGL and WebXR capabilities…</div>
          )}
        </div>
      </div>

      {/* Rendering & Visual Tuning */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0b0b10] p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium text-zinc-100">Visual &amp; Rendering Tuning</h3>
          <button
            type="button"
            onClick={() => spatialStore.resetSettingsToDefaults()}
            className="flex items-center gap-1 rounded border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 hover:border-red-500/40 hover:text-zinc-200"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Defaults</span>
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 text-[12px]">
          <label className="space-y-1">
            <span className="text-zinc-400">Rendering Quality</span>
            <select
              value={s.quality}
              onChange={(e) => spatialStore.updateSettings({ quality: e.target.value as SpatialQuality })}
              className="w-full rounded-lg border border-zinc-800 bg-black px-2.5 py-1.5 text-zinc-100"
            >
              <option value="eco">Eco (Low GPU load)</option>
              <option value="balanced">Balanced (RTX 3050 recommended)</option>
              <option value="high">High</option>
              <option value="ultra">Ultra</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-zinc-400">Default Material Mode</span>
            <select
              value={s.materialMode}
              onChange={(e) => spatialStore.updateSettings({ materialMode: e.target.value as SpatialMaterialMode })}
              className="w-full rounded-lg border border-zinc-800 bg-black px-2.5 py-1.5 text-zinc-100"
            >
              <option value="hologram">Crimson Hologram</option>
              <option value="wireframe">Wireframe</option>
              <option value="pbr">PBR Studio Reflective</option>
              <option value="xray">X-Ray Translucent</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-zinc-400">Lighting Preset</span>
            <select
              value={s.lightingPreset}
              onChange={(e) => spatialStore.updateSettings({ lightingPreset: e.target.value as SpatialLightingPreset })}
              className="w-full rounded-lg border border-zinc-800 bg-black px-2.5 py-1.5 text-zinc-100"
            >
              <option value="crimson_core">Crimson Core</option>
              <option value="studio_white">Studio White</option>
              <option value="obsidian_stealth">Obsidian Stealth</option>
              <option value="clinical_xray">Clinical X-Ray</option>
            </select>
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-zinc-400">
              <span>Particle Density</span>
              <span className="font-mono text-zinc-200">{Math.round(s.particleDensity * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.2}
              max={1.5}
              step={0.05}
              value={s.particleDensity}
              onChange={(e) => spatialStore.updateSettings({ particleDensity: Number(e.target.value) })}
              className="w-full accent-red-500"
            />
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-zinc-400">
              <span>Hologram Brightness</span>
              <span className="font-mono text-zinc-200">{s.hologramBrightness.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.4}
              max={1.8}
              step={0.05}
              value={s.hologramBrightness}
              onChange={(e) => spatialStore.updateSettings({ hologramBrightness: Number(e.target.value) })}
              className="w-full accent-red-500"
            />
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-zinc-400">
              <span>Crimson Intensity</span>
              <span className="font-mono text-zinc-200">{s.crimsonIntensity.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.2}
              max={1.6}
              step={0.05}
              value={s.crimsonIntensity}
              onChange={(e) => spatialStore.updateSettings({ crimsonIntensity: Number(e.target.value) })}
              className="w-full accent-red-500"
            />
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-zinc-400">
              <span>Animation Speed</span>
              <span className="font-mono text-zinc-200">{s.animationSpeed.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.2}
              max={2.2}
              step={0.05}
              value={s.animationSpeed}
              onChange={(e) => spatialStore.updateSettings({ animationSpeed: Number(e.target.value) })}
              className="w-full accent-red-500"
            />
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-zinc-400">
              <span>Object Sensitivity</span>
              <span className="font-mono text-zinc-200">{s.objectSensitivity.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.4}
              max={2.0}
              step={0.05}
              value={s.objectSensitivity}
              onChange={(e) => spatialStore.updateSettings({ objectSensitivity: Number(e.target.value) })}
              className="w-full accent-red-500"
            />
          </label>

          <label className="space-y-1">
            <div className="flex justify-between text-zinc-400">
              <span>Hand Tracking Sensitivity</span>
              <span className="font-mono text-zinc-200">{s.handSensitivity.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.4}
              max={2.0}
              step={0.05}
              value={s.handSensitivity}
              onChange={(e) => spatialStore.updateSettings({ handSensitivity: Number(e.target.value) })}
              className="w-full accent-red-500"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-4 border-t border-white/[0.06] pt-3 text-[12px]">
          <label className="flex items-center gap-2 text-zinc-300">
            <input
              type="checkbox"
              checked={s.gridVisible}
              onChange={(e) => spatialStore.updateSettings({ gridVisible: e.target.checked })}
              className="accent-red-500"
            />
            <span>Show Holographic Grid</span>
          </label>
          <label className="flex items-center gap-2 text-zinc-300">
            <input
              type="checkbox"
              checked={s.handControlsEnabled}
              onChange={(e) => spatialStore.updateSettings({ handControlsEnabled: e.target.checked })}
              className="accent-red-500"
            />
            <span>Enable Hand Gesture Control</span>
          </label>
          <label className="flex items-center gap-2 text-zinc-300">
            <input
              type="checkbox"
              checked={s.showGestureOverlay}
              onChange={(e) => spatialStore.updateSettings({ showGestureOverlay: e.target.checked })}
              className="accent-red-500"
            />
            <span>Show Hand Skeleton Overlay</span>
          </label>
          <label className="flex items-center gap-2 text-zinc-300">
            <input
              type="checkbox"
              checked={s.showPerfMonitor}
              onChange={(e) => spatialStore.updateSettings({ showPerfMonitor: e.target.checked })}
              className="accent-red-500"
            />
            <span>Show Performance Monitor</span>
          </label>
        </div>
      </div>

      {/* Camera & Gesture Calibration */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-white/[0.08] bg-[#0b0b10] p-4 space-y-3 text-[12px]">
          <div className="flex items-center gap-2 font-medium text-zinc-100">
            <Hand className="h-4 w-4 text-red-400" />
            <span>Camera &amp; Hand Calibration</span>
          </div>

          <label className="block space-y-1">
            <span className="text-zinc-400">Camera Selection</span>
            <div className="flex gap-2">
              <select
                value={visionState.settings.camera.primaryDeviceId}
                onChange={(e) => {
                  const id = e.target.value;
                  visionOrchestrator.updateSettings({
                    camera: { ...visionState.settings.camera, primaryDeviceId: id },
                  });
                  if (visionState.status === 'active' && id) {
                    void visionOrchestrator.startCamera(id);
                  }
                }}
                className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-black px-2.5 py-1.5 text-zinc-100"
              >
                <option value="">Default System Camera</option>
                {visionState.devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Camera ${d.deviceId.slice(0, 6)}`}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  if (visionState.status === 'active') visionOrchestrator.stopAll();
                  else void visionOrchestrator.startCamera(visionState.settings.camera.primaryDeviceId || undefined);
                }}
                className="rounded-lg border border-red-500/35 bg-red-950/40 px-2.5 py-1.5 text-[11px] text-red-200 hover:bg-red-900/50"
              >
                {visionState.status === 'active' ? 'Stop' : 'Start'}
              </button>
            </div>
          </label>

          <label className="block space-y-1">
            <span className="text-zinc-400">Preferred Hand</span>
            <select
              value={s.calibration.preferredHand}
              onChange={(e) =>
                spatialStore.updateCalibration({
                  preferredHand: e.target.value as 'both' | 'left' | 'right',
                })
              }
              className="w-full rounded-lg border border-zinc-800 bg-black px-2.5 py-1.5 text-zinc-100"
            >
              <option value="both">Both Hands</option>
              <option value="right">Right Hand</option>
              <option value="left">Left Hand</option>
            </select>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={handleCalibrateHand}
              className="flex items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-950/35 px-3 py-1.5 text-[11px] text-red-200 hover:bg-red-900/45"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Calibrate from Live Hand</span>
            </button>
            <span className="font-mono text-[10px] text-zinc-500">
              Pinch: {s.calibration.pinchThreshold.toFixed(2)}
            </span>
          </div>

          {calMessage && (
            <div className="rounded-lg border border-red-500/25 bg-black/50 px-2.5 py-1.5 text-[11px] text-zinc-300">
              {calMessage}
            </div>
          )}
        </div>

        {/* Model Library & GLB/GLTF Import */}
        <div className="rounded-xl border border-white/[0.08] bg-[#0b0b10] p-4 space-y-3 text-[12px]">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-medium text-zinc-100">
              <Box className="h-4 w-4 text-red-400" />
              <span>Model Library &amp; GLB/GLTF/OBJ/STL</span>
            </div>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-950/40 px-2.5 py-1 text-[11px] text-red-200 hover:bg-red-900/50"
            >
              <Upload className="h-3 w-3" />
              <span>Import 3D Model</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".glb,.gltf,.obj,.stl"
              className="hidden"
              onChange={(e) => {
                handleUploadGltf(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>

          <div className="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto pr-1">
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
                  }}
                  className={`truncate rounded-lg border px-2 py-1.5 text-left text-[11px] transition-colors ${
                    active
                      ? 'border-red-500 bg-red-950/45 text-white'
                      : 'border-zinc-800 bg-black/40 text-zinc-300 hover:border-red-500/35'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          {spatial.object.customModelName && (
            <div className="flex items-center justify-between rounded bg-red-950/30 px-2.5 py-1 text-[11px] text-red-200">
              <span className="truncate">Custom: {spatial.object.customModelName}</span>
              <button
                type="button"
                onClick={() => spatialStore.clearCustomGltf()}
                className="ml-2 text-zinc-400 hover:text-white"
              >
                Clear
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Continuous VISION Camera, Animal Recognition, Exclusive Sphere Hand Control & Opt-In Face Recognition */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-white/[0.08] bg-[#0b0b10] p-4 space-y-3 text-[12px]">
          <div className="flex items-center justify-between">
            <span className="font-medium text-zinc-100">Continuous Perception &amp; Sphere Control</span>
            <span className="rounded border border-red-500/35 bg-black px-2 py-0.5 font-mono text-[10px] text-red-200">
              CAM: {visionState.continuousState}
            </span>
          </div>
          <p className="text-[11px] text-zinc-400">
            Preview visibility and background perception are completely independent. Normal hand movement never moves the sphere unless Exclusive Sphere Control is explicitly activated.
          </p>
          <div className="space-y-2">
            <label className="flex items-center justify-between rounded-lg bg-white/[0.025] px-3 py-2">
              <span className="text-zinc-200">Show Camera Preview Overlay</span>
              <input
                type="checkbox"
                checked={visionState.settings.camera.previewVisible}
                onChange={(e) => visionOrchestrator.setPreviewVisible(e.target.checked)}
                className="accent-red-500"
              />
            </label>
            <label className="flex items-center justify-between rounded-lg bg-white/[0.025] px-3 py-2">
              <span className="text-zinc-200">Animal Recognition (local COCO labels)</span>
              <input
                type="checkbox"
                checked={visionState.settings.modules.animalRecognition}
                onChange={(e) => visionOrchestrator.toggleModule('animalRecognition', e.target.checked)}
                className="accent-red-500"
              />
            </label>
            <label className="flex items-center justify-between rounded-lg bg-white/[0.025] px-3 py-2">
              <span className="text-zinc-200">Opt-in Local Face Recognition</span>
              <input
                type="checkbox"
                checked={visionState.settings.modules.faceRecognition}
                onChange={(e) => {
                  if (e.target.checked && !visionState.settings.modules.faceDetection) {
                    visionOrchestrator.toggleModule('faceDetection', true);
                  }
                  visionOrchestrator.toggleModule('faceRecognition', e.target.checked);
                }}
                className="accent-red-500"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
            <span className="text-[11px] text-zinc-400">
              Sphere Hand Control:{' '}
              <strong className={sphereCtrl.active ? 'text-red-300' : 'text-zinc-200'}>
                {sphereCtrl.active ? 'ACTIVE (Exclusive)' : 'OFF (Automatic)'}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => {
                if (sphereCtrl.active) sphereControlService.release();
                else sphereControlService.activate();
              }}
              className="rounded-lg border border-red-500/45 bg-red-950/50 px-2.5 py-1 text-[11px] text-red-100 hover:bg-red-900/60"
            >
              {sphereCtrl.active ? 'Release Sphere Control' : 'Activate Sphere Control'}
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#0b0b10] p-4 space-y-3 text-[12px]">
          <div className="flex items-center justify-between">
            <span className="font-medium text-zinc-100">Encrypted Local Face Profiles</span>
            <span className="font-mono text-[10px] text-zinc-500">AES-GCM Local Only</span>
          </div>
          <p className="text-[11px] text-zinc-400">
            Lightweight landmark-geometry descriptors encrypted locally on this device and never uploaded to any external AI. Requires explicit consent.
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={faceLabelInput}
              onChange={(e) => setFaceLabelInput(e.target.value)}
              placeholder="Profile name (e.g. Kabeer)"
              className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-black px-2.5 py-1.5 text-[11px] text-zinc-100 placeholder:text-zinc-600"
            />
            <button
              type="button"
              onClick={() => void handleEnrollFace()}
              className="rounded-lg border border-red-500/45 bg-red-950/50 px-3 py-1.5 text-[11px] text-red-100 hover:bg-red-900/60"
            >
              Enrol
            </button>
          </div>
          <label className="flex items-center gap-2 text-[11px] text-zinc-300">
            <input
              type="checkbox"
              checked={faceConsentChecked}
              onChange={(e) => setFaceConsentChecked(e.target.checked)}
              className="accent-red-500"
            />
            <span>I explicitly consent to storing an encrypted local face template.</span>
          </label>
          {faceStatusMsg && (
            <div className="rounded-lg border border-red-500/25 bg-black/50 px-2.5 py-1.5 text-[11px] text-zinc-300">
              {faceStatusMsg}
            </div>
          )}
          <div className="max-h-24 space-y-1 overflow-y-auto">
            {faceProfiles.length === 0 ? (
              <div className="text-[11px] text-zinc-500">No local profiles enrolled.</div>
            ) : (
              faceProfiles.map((p) => (
                <div
                  key={p.profileId}
                  className="flex items-center justify-between rounded border border-white/[0.06] bg-black/40 px-2.5 py-1 text-[11px]"
                >
                  <span className="truncate text-zinc-200">{p.label}</span>
                  <button
                    type="button"
                    onClick={() => {
                      faceRecognitionService.deleteProfile(p.profileId);
                      setFaceProfiles(faceRecognitionService.listProfiles());
                    }}
                    className="ml-2 text-red-400 hover:text-red-300"
                  >
                    Delete
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Live Performance Monitor & Emergency Shutdown */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-red-500/25 bg-[#0e0708] p-4">
        <div className="flex items-center gap-3">
          <Activity className="h-4 w-4 text-red-400" />
          <div className="text-[11px] text-zinc-300">
            <div className="font-medium text-zinc-100">Performance &amp; Safety</div>
            <div className="font-mono text-[10px] text-zinc-400">
              {spatial.perf.fps} FPS · {spatial.perf.frameMs.toFixed(1)} ms · {spatial.perf.drawCalls} draws · {spatial.perf.geometries} geo · {spatial.perf.textures} tex
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={handleEmergencyStop}
          className="flex items-center gap-1.5 rounded-lg border border-red-500/60 bg-red-950/75 px-3.5 py-2 text-[12px] font-medium text-red-100 hover:bg-red-800/80"
        >
          <ShieldAlert className="h-4 w-4" />
          <span>Emergency Spatial &amp; Camera Shutdown</span>
        </button>
      </div>
    </div>
  );
};
