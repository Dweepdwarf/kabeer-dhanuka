import React, { useEffect, useState } from 'react';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Eye,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { SUPPORTED_24_GESTURES } from '../../services/vision/HandGestureService';
import { visionOrchestrator, type VisionState } from '../../services/vision/VisionOrchestrator';
import type { HandGestureName, ProcessingQuality, ResolutionPreset, VisionModuleKey } from '../../types/vision';
import { CameraPreview } from '../CameraPreview';

const MODULE_META: Array<{ key: VisionModuleKey; label: string; description: string; note?: string }> = [
  {
    key: 'objectDetection',
    label: 'Object detection (EfficientDet-Lite0)',
    description: 'Detects common objects locally via MediaPipe with bounding boxes and confidence.',
  },
  {
    key: 'objectTracking',
    label: 'Persistent object tracking',
    description: 'Assigns temporary session IDs to track entry, movement direction, and exit.',
  },
  {
    key: 'handTracking',
    label: 'Hand tracking (21 landmarks)',
    description: 'Tracks up to two hands simultaneously using MediaPipe Hand Landmarker.',
  },
  {
    key: 'gestureRecognition',
    label: 'Hand gesture recognition',
    description: 'Recognises open palm, fist, thumbs up/down, pointing, peace, pinch, OK, waving, and two-hand spread.',
  },
  {
    key: 'faceDetection',
    label: 'Face detection & head orientation',
    description: 'Optional local face boxes and yaw/pitch/roll cues. Never performs identity recognition.',
    note: 'Off by default for privacy',
  },
  {
    key: 'facialExpression',
    label: 'Uncertain facial expression cues',
    description: 'Estimates approximate visual expression cues from blendshapes. Never diagnoses feelings.',
    note: 'Requires Face Detection',
  },
  {
    key: 'poseTracking',
    label: 'Body & pose tracking (33 landmarks)',
    description: 'Tracks body orientation and coarse activity estimates locally via MediaPipe Pose.',
    note: 'Off by default to save GPU',
  },
  {
    key: 'sceneUnderstanding',
    label: 'Local scene understanding',
    description: 'Infers workspace/room hints, lighting, and object spatial relations from local detections.',
  },
  {
    key: 'ocr',
    label: 'On-device OCR (Tesseract.js)',
    description: 'Reads printed text, headings, and simple tables on demand without automatic saving.',
  },
  {
    key: 'qrBarcode',
    label: 'QR & barcode scanner',
    description: 'Decodes QR codes locally via jsQR and barcodes via BarcodeDetector with link safety warnings.',
  },
  {
    key: 'colorShape',
    label: 'Colour, contrast & shape analysis',
    description: 'Extracts dominant RGB/HEX swatches, lighting level, texture hints, and basic shapes.',
  },
  {
    key: 'changeDetection',
    label: 'Visual change detection',
    description: 'Monitors frame luminance deltas to detect notable scene shifts in real time.',
  },
];

const RESOLUTIONS: ResolutionPreset[] = ['auto', '360p', '480p', '720p', '1080p', 'max'];
const QUALITIES: Array<{ key: ProcessingQuality; label: string; note: string }> = [
  { key: 'eco', label: 'Eco', note: '240px sample · Lowest CPU/GPU load' },
  { key: 'balanced', label: 'Balanced', note: '320px sample · Smooth laptop default' },
  { key: 'high', label: 'High', note: '400px sample · Best for RTX 3050 GPU' },
];

export const VisionSettingsSection: React.FC = () => {
  const [state, setState] = useState<VisionState>(() => visionOrchestrator.getState());

  useEffect(() => {
    const unsub = visionOrchestrator.subscribe(setState);
    void visionOrchestrator.refreshDevices();
    return unsub;
  }, []);

  const { settings, capabilities, snapshot, devices } = state;
  const { camera, modules } = settings;
  const telemetry = snapshot.telemetry;

  const [webglSupport] = useState<'ready' | 'unavailable'>(() => {
    try {
      const c = document.createElement('canvas');
      return c.getContext('webgl2') || c.getContext('webgl') ? 'ready' : 'unavailable';
    } catch {
      return 'unavailable';
    }
  });

  const connectionRows: Array<{
    name: string;
    connected: boolean;
    statusLabel: string;
    detail: string;
  }> = [
    {
      name: 'Camera',
      connected: state.status === 'active',
      statusLabel:
        state.status === 'active'
          ? 'Connected'
          : state.status === 'requesting'
            ? 'Requesting…'
            : state.status === 'error'
              ? 'Error'
              : 'Standby (Off)',
      detail:
        state.status === 'active'
          ? `${telemetry.resolutionActual} · Permission ${state.permissionState}`
          : state.error || `${devices.length} device(s) detected · Starts on command or button`,
    },
    {
      name: 'Hand tracking (MediaPipe)',
      connected: state.status === 'active' && modules.handTracking && !telemetry.moduleErrors.handTracking,
      statusLabel: telemetry.moduleErrors.handTracking
        ? 'Error'
        : state.status === 'active' && modules.handTracking
          ? `Active (${telemetry.handFps} FPS)`
          : modules.handTracking
            ? 'Ready (waiting for camera)'
            : 'Disabled',
      detail:
        telemetry.moduleErrors.handTracking ||
        `WASM: ${telemetry.wasmSource === 'local' ? 'Local 1.5.0' : telemetry.wasmSource === 'cdn' ? 'CDN 1.5.0' : 'Loads on start'} · Delegate: ${telemetry.delegateUsed}`,
    },
    {
      name: 'Hologram renderer (WebGL)',
      connected: webglSupport === 'ready',
      statusLabel: webglSupport === 'ready' ? 'Ready' : 'Unavailable',
      detail:
        webglSupport === 'ready'
          ? 'Three.js WebGL context available on this browser.'
          : 'WebGL is disabled or unsupported in this environment.',
    },
    {
      name: 'Browser control',
      connected: settings.youtubeGesturesEnabled,
      statusLabel: settings.youtubeGesturesEnabled ? 'In-page media only' : 'Disabled',
      detail: 'Browser sandbox permits controlling in-page audio/video elements only. Separate YouTube tabs require a companion extension/bridge.',
    },
    {
      name: 'Windows desktop bridge',
      connected: false,
      statusLabel: 'Not connected',
      detail: 'No native Windows companion process is running in this browser session. External Windows app switching and OS actions are honestly unavailable until installed.',
    },
  ];

  const toggleGestureEnabled = (gesture: HandGestureName) => {
    const disabled = settings.disabledGestures ?? [];
    const next = disabled.includes(gesture)
      ? disabled.filter((g) => g !== gesture)
      : [...disabled, gesture];
    visionOrchestrator.updateSettings({ disabledGestures: next });
  };

  return (
    <div className="space-y-6">
      <CameraPreview />

      {/* Live Connection Status Matrix */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-3">
        <div>
          <h3 className="text-[14px] font-medium text-[#F2F2F5]">Connection status</h3>
          <p className="mt-0.5 text-[12px] text-[#8B8B96]">
            Real-time status for local hardware, vision engines, and external control bridges.
          </p>
        </div>
        <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
          {connectionRows.map((row) => (
            <div key={row.name} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
                  {row.connected ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5 shrink-0 text-[#6E6E7A]" />
                  )}
                  <span>{row.name}</span>
                </div>
                <p className="pl-5 text-[11px] text-[#8B8B96]">{row.detail}</p>
              </div>
              <span
                className={`pl-5 sm:pl-0 shrink-0 text-[11px] font-medium ${
                  row.connected ? 'text-emerald-300' : 'text-[#8B8B96]'
                }`}
              >
                {row.statusLabel}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Runtime Telemetry & Privacy Guardrails */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[14px] font-medium text-[#F2F2F5]">Vision runtime &amp; privacy</h3>
            <p className="mt-0.5 text-[12px] text-[#8B8B96]">
              Permission state: <span className="capitalize text-[#E4E4EA]">{state.permissionState}</span> ·
              Delegate: <span className="font-mono text-[#C4B5FD]">{telemetry.delegateUsed}</span> ·
              Actual feed: <span className="font-mono text-[#E4E4EA]">{telemetry.resolutionActual}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => visionOrchestrator.clearVisualMemory(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear visual memory ({state.visualMemory.length})
            </button>
            <button
              type="button"
              onClick={() => visionOrchestrator.stopAll()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-1.5 text-[12px] font-medium text-red-200 hover:bg-red-500/20"
            >
              <CameraOff className="h-3.5 w-3.5" />
              Emergency stop all
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 border-t border-white/[0.06] pt-4 text-[12px]">
          <div className="rounded-xl border border-white/[0.05] bg-[#07070B] p-3">
            <div className="text-[11px] text-[#6E6E7A]">Loop / Hand FPS</div>
            <div className="mt-1 font-mono text-[15px] font-medium text-[#F2F2F5] tabular-nums">
              {telemetry.fps} / {telemetry.handFps}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.05] bg-[#07070B] p-3">
            <div className="text-[11px] text-[#6E6E7A]">Frame latency</div>
            <div className="mt-1 font-mono text-[15px] font-medium text-[#F2F2F5] tabular-nums">
              {telemetry.lastFrameProcessMs} ms
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.05] bg-[#07070B] p-3">
            <div className="text-[11px] text-[#6E6E7A]">Lighting / Frames</div>
            <div className="mt-1 font-mono text-[13px] font-medium text-[#F2F2F5] tabular-nums">
              {telemetry.avgLuminance > 0 ? `L${telemetry.avgLuminance}` : '—'} · {telemetry.framesProcessed}
            </div>
          </div>
          <div className="rounded-xl border border-white/[0.05] bg-[#07070B] p-3">
            <div className="text-[11px] text-[#6E6E7A]">Cloud uploads</div>
            <div className="mt-1 text-[13px] font-medium text-[#F2F2F5]">
              {settings.periodicCloudAnalysis ? 'Periodic opt-in ON' : 'Manual snapshot only'}
            </div>
          </div>
        </div>

        {telemetry.lightingWarning && (
          <div className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
            {telemetry.lightingWarning}
          </div>
        )}

        {Object.keys(telemetry.moduleErrors).length > 0 && (
          <div className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-[12px] text-amber-200 space-y-1">
            {Object.entries(telemetry.moduleErrors).map(([mod, msg]) => (
              <div key={mod}>
                <span className="font-medium">{mod}:</span> {msg}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Hardware Controls & Secondary Camera */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[14px] font-medium text-[#F2F2F5]">Camera hardware &amp; multi-stream</h3>
            <p className="mt-0.5 text-[12px] text-[#8B8B96]">
              Controls apply directly via WebRTC track constraints when supported by your camera driver.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void visionOrchestrator.refreshDevices()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh cameras ({devices.length})
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="block text-[12px]">
            <span className="text-[#A1A1AA]">Target resolution</span>
            <select
              value={camera.resolution}
              onChange={(e) => {
                const res = e.target.value as ResolutionPreset;
                visionOrchestrator.updateCameraSettings({ resolution: res });
                if (state.status === 'active') void visionOrchestrator.startCamera();
              }}
              className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[#F2F2F5]"
            >
              {RESOLUTIONS.map((r) => (
                <option key={r} value={r}>
                  {r.toUpperCase()}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-[12px]">
            <span className="text-[#A1A1AA]">Secondary camera (optional PIP)</span>
            <select
              value={camera.secondaryDeviceId}
              onChange={(e) => void visionOrchestrator.startSecondaryCamera(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[#F2F2F5]"
            >
              <option value="">None (single camera)</option>
              {devices
                .filter((d) => d.deviceId !== camera.primaryDeviceId)
                .map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label} ({d.kind})
                  </option>
                ))}
            </select>
          </label>

          <label className="block text-[12px]">
            <div className="flex justify-between">
              <span className="text-[#A1A1AA]">Target frame rate</span>
              <span className="font-mono text-[#F2F2F5]">{camera.frameRate} fps</span>
            </div>
            <input
              type="range"
              min={10}
              max={60}
              step={2}
              value={camera.frameRate}
              onChange={(e) =>
                visionOrchestrator.updateCameraSettings({ frameRate: parseInt(e.target.value, 10) })
              }
              className="mt-3 w-full"
            />
          </label>
        </div>

        {state.secondaryError && (
          <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">
            {state.secondaryError}
          </p>
        )}

        {/* Image adjustments shown cleanly when camera reports capability ranges */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 border-t border-white/[0.06] pt-4">
          {(['brightness', 'contrast', 'saturation'] as const).map((prop) => {
            const range = capabilities[prop];
            return (
              <label key={prop} className="block text-[12px]">
                <div className="flex justify-between">
                  <span className="capitalize text-[#A1A1AA]">{prop}</span>
                  <span className="font-mono text-[#8B8B96]">
                    {range ? (camera[prop] ?? 'Auto') : 'Driver default'}
                  </span>
                </div>
                <input
                  type="range"
                  disabled={!range}
                  min={range?.min ?? 0}
                  max={range?.max ?? 100}
                  step={range?.step ?? 1}
                  value={range ? (camera[prop] ?? (range.min + range.max) / 2) : 50}
                  onChange={(e) =>
                    visionOrchestrator.updateCameraSettings({
                      [prop]: parseFloat(e.target.value),
                    })
                  }
                  className="mt-2.5 w-full disabled:opacity-40"
                />
              </label>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-4 border-t border-white/[0.06] pt-4 text-[12px]">
          <label className="inline-flex items-center gap-2 text-[#C4C4CE]">
            <input
              type="checkbox"
              checked={camera.previewVisible}
              onChange={(e) =>
                visionOrchestrator.updateCameraSettings({ previewVisible: e.target.checked })
              }
            />
            Show camera preview
          </label>
          <label className="inline-flex items-center gap-2 text-[#C4C4CE]">
            <input
              type="checkbox"
              checked={settings.sphereReactionsEnabled}
              onChange={(e) =>
                visionOrchestrator.updateSettings({ sphereReactionsEnabled: e.target.checked })
              }
            />
            Subtle AtomicSphere reactions
          </label>
          <label className="inline-flex items-center gap-2 text-[#C4C4CE]">
            <input
              type="checkbox"
              checked={settings.gestureActionsEnabled}
              onChange={(e) =>
                visionOrchestrator.updateSettings({ gestureActionsEnabled: e.target.checked })
              }
            />
            Allow safe hand gesture actions
          </label>
        </div>
      </div>

      {/* Performance & Sampling */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-5">
        <h3 className="text-[14px] font-medium text-[#F2F2F5]">Processing quality &amp; thresholds</h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {QUALITIES.map((q) => {
            const active = settings.processingQuality === q.key;
            return (
              <button
                key={q.key}
                type="button"
                onClick={() => visionOrchestrator.updateSettings({ processingQuality: q.key })}
                className={`rounded-xl border px-4 py-3 text-left transition-colors ${
                  active
                    ? 'border-[#7C3AED]/60 bg-[#14141D] text-[#F2F2F5]'
                    : 'border-white/[0.06] text-[#A1A1AA] hover:border-white/[0.14]'
                }`}
              >
                <div className="text-[13px] font-medium">{q.label}</div>
                <div className="mt-0.5 text-[11px] text-[#6E6E7A]">{q.note}</div>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 pt-1">
          <label className="block text-[12px]">
            <div className="flex justify-between">
              <span className="text-[#A1A1AA]">Local sample rate</span>
              <span className="font-mono text-[#F2F2F5]">{settings.sampleRateHz} Hz</span>
            </div>
            <input
              type="range"
              min={1}
              max={15}
              step={1}
              value={settings.sampleRateHz}
              onChange={(e) =>
                visionOrchestrator.updateSettings({ sampleRateHz: parseInt(e.target.value, 10) })
              }
              className="mt-2.5 w-full"
            />
          </label>
          <label className="block text-[12px]">
            <div className="flex justify-between">
              <span className="text-[#A1A1AA]">Object confidence threshold</span>
              <span className="font-mono text-[#F2F2F5]">
                {Math.round(settings.confidenceThreshold * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.25}
              max={0.85}
              step={0.03}
              value={settings.confidenceThreshold}
              onChange={(e) =>
                visionOrchestrator.updateSettings({
                  confidenceThreshold: parseFloat(e.target.value),
                })
              }
              className="mt-2.5 w-full"
            />
          </label>
          <label className="block text-[12px]">
            <div className="flex justify-between">
              <span className="text-[#A1A1AA]">Tracking stability</span>
              <span className="font-mono text-[#F2F2F5]">
                {Math.round(settings.trackingStability * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.2}
              max={0.95}
              step={0.05}
              value={settings.trackingStability}
              onChange={(e) =>
                visionOrchestrator.updateSettings({
                  trackingStability: parseFloat(e.target.value),
                })
              }
              className="mt-2.5 w-full"
            />
          </label>
        </div>
      </div>

      {/* 12 Independent Vision Module Toggles */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-medium text-[#F2F2F5]">Vision capability modules</h3>
            <p className="mt-0.5 text-[12px] text-[#8B8B96]">
              Each module loads lazily on device only when enabled and the camera is running.
            </p>
          </div>
          <Eye className="h-4 w-4 text-[#A78BFA] shrink-0" />
        </div>
        <div className="divide-y divide-white/[0.06]">
          {MODULE_META.map((item) => {
            const enabled = modules[item.key];
            const isLoading = telemetry.loadingModules.includes(item.key);
            return (
              <div key={item.key} className="flex items-center justify-between gap-4 px-5 py-3.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[13px]">
                    <span className="font-medium text-[#F2F2F5]">{item.label}</span>
                    {isLoading && (
                      <span className="text-[11px] text-[#C4B5FD]">Loading model…</span>
                    )}
                    {item.note && (
                      <span className="text-[11px] text-[#6E6E7A]">{item.note}</span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[12px] text-[#8B8B96]">{item.description}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={`Toggle ${item.label}`}
                  onClick={() => visionOrchestrator.toggleModule(item.key, !enabled)}
                  className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                    enabled ? 'bg-[#7C3AED]' : 'bg-white/[0.12]'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[#F2F2F5] transition-transform ${
                      enabled ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Spatial Intelligence & Interactive AR Controls */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-5">
        <div>
          <h3 className="text-[14px] font-medium text-[#F2F2F5]">Spatial Intelligence &amp; AR Controls</h3>
          <p className="mt-0.5 text-[12px] text-[#8B8B96]">
            Tune hand-gesture tracking sensitivity, cooldowns, 3D hologram interaction, air drawing, and honest external control boundaries.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="block text-[12px]">
            <div className="flex justify-between">
              <span className="text-[#A1A1AA]">Gesture sensitivity</span>
              <span className="font-mono text-[#F2F2F5]">{settings.gestureSensitivity.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={1.5}
              step={0.05}
              value={settings.gestureSensitivity}
              onChange={(e) =>
                visionOrchestrator.updateSettings({ gestureSensitivity: parseFloat(e.target.value) })
              }
              className="mt-2.5 w-full"
            />
          </label>
          <label className="block text-[12px]">
            <div className="flex justify-between">
              <span className="text-[#A1A1AA]">Gesture cooldown</span>
              <span className="font-mono text-[#F2F2F5]">{settings.gestureCooldownMs} ms</span>
            </div>
            <input
              type="range"
              min={200}
              max={1500}
              step={20}
              value={settings.gestureCooldownMs}
              onChange={(e) =>
                visionOrchestrator.updateSettings({ gestureCooldownMs: parseInt(e.target.value, 10) })
              }
              className="mt-2.5 w-full"
            />
          </label>
          <label className="block text-[12px]">
            <span className="text-[#A1A1AA]">Performance mode</span>
            <select
              value={settings.performanceMode}
              onChange={(e) =>
                visionOrchestrator.updateSettings({
                  performanceMode: e.target.value as 'auto' | 'balanced' | 'performance',
                })
              }
              className="mt-1.5 w-full rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[#F2F2F5]"
            >
              <option value="auto">Auto (follows quality preset)</option>
              <option value="balanced">Balanced</option>
              <option value="performance">Performance (lower latency/load)</option>
            </select>
          </label>
        </div>

        <div className="divide-y divide-white/[0.06] border-t border-white/[0.06]">
          {[
            {
              key: 'hologramControlsEnabled' as const,
              label: 'Hand control for 3D holograms',
              desc: 'Pinch-drag to rotate, two-hand pinch/spread to scale, open palm to pause.',
            },
            {
              key: 'airDrawingEnabled' as const,
              label: 'Index-finger air drawing',
              desc: 'Allows drawing live on the Air Diagram Board when the camera and board are both open.',
            },
            {
              key: 'youtubeGesturesEnabled' as const,
              label: 'In-app YouTube / media gestures',
              desc: 'Open palm play/pause, swipe L/R seek ±10s, thumbs up/down volume (in-page media only).',
            },
            {
              key: 'globalGestureControlEnabled' as const,
              label: 'Global Windows gesture bridge (master switch)',
              desc: 'Off by default. Controlling external Windows apps requires the native JARVIS Windows companion bridge.',
            },
          ].map((item) => {
            const enabled = settings[item.key];
            return (
              <div key={item.key} className="flex items-center justify-between gap-4 py-3">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[#F2F2F5]">{item.label}</div>
                  <p className="mt-0.5 text-[12px] text-[#8B8B96]">{item.desc}</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={`Toggle ${item.label}`}
                  onClick={() => visionOrchestrator.updateSettings({ [item.key]: !enabled })}
                  className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                    enabled ? 'bg-[#7C3AED]' : 'bg-white/[0.12]'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-[#F2F2F5] transition-transform ${
                      enabled ? 'translate-x-4' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>

        {/* Calibration & Per-Gesture Controls (24 Gestures) */}
        <div className="space-y-4 border-t border-white/[0.06] pt-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-[12px]">
              <div className="flex justify-between">
                <span className="text-[#A1A1AA]">Gesture confidence threshold</span>
                <span className="font-mono text-[#F2F2F5]">
                  {Math.round((settings.gestureConfidenceMin ?? 0.7) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.5}
                max={0.95}
                step={0.05}
                value={settings.gestureConfidenceMin ?? 0.7}
                onChange={(e) =>
                  visionOrchestrator.updateSettings({ gestureConfidenceMin: parseFloat(e.target.value) })
                }
                className="mt-2 w-full"
              />
            </label>
            <label className="block text-[12px]">
              <div className="flex justify-between">
                <span className="text-[#A1A1AA]">Hand-size calibration scale</span>
                <span className="font-mono text-[#F2F2F5]">
                  {(settings.gestureCalibrationScale ?? 1).toFixed(2)}×
                </span>
              </div>
              <input
                type="range"
                min={0.7}
                max={1.4}
                step={0.05}
                value={settings.gestureCalibrationScale ?? 1}
                onChange={(e) =>
                  visionOrchestrator.updateSettings({ gestureCalibrationScale: parseFloat(e.target.value) })
                }
                className="mt-2 w-full"
              />
            </label>
          </div>
          <div>
            <div className="flex items-center justify-between text-[12px] mb-2">
              <span className="text-[#A1A1AA]">
                24 Supported gestures (click to enable/disable)
              </span>
              {snapshot.latestGesture && (
                <span className="font-mono text-[11px] text-[#C4B5FD]">
                  Last: {snapshot.latestGesture.gesture} ({Math.round(snapshot.latestGesture.confidence * 100)}%)
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {SUPPORTED_24_GESTURES.map((g) => {
                const isDisabled = (settings.disabledGestures ?? []).includes(g);
                return (
                  <button
                    key={g}
                    type="button"
                    onClick={() => toggleGestureEnabled(g)}
                    className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                      isDisabled
                        ? 'border-white/[0.06] bg-transparent text-[#5C5C66] line-through'
                        : 'border-[#7C3AED]/40 bg-[#141422] text-[#E9D5FF] hover:border-[#7C3AED]'
                    }`}
                  >
                    {g}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Privacy Notice */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 flex items-start gap-3">
        {settings.periodicCloudAnalysis ? (
          <ShieldAlert className="h-4 w-4 text-amber-300 mt-0.5 shrink-0" />
        ) : (
          <ShieldCheck className="h-4 w-4 text-emerald-300 mt-0.5 shrink-0" />
        )}
        <div className="text-[12px] leading-relaxed text-[#A1A1AA]">
          <p className="font-medium text-[#F2F2F5]">Privacy guarantees</p>
          <p className="mt-1">
            The camera is always OFF by default and releases tracks immediately when stopped or when closing Live Vision. No raw video is recorded or saved automatically. OpenRouter Vision only receives a single compressed JPEG snapshot when you click Analyse Snapshot or explicitly enable temporary periodic analysis for the current session. Facial identity recognition and covert monitoring are not implemented.
          </p>
          <div className="mt-2 inline-flex items-center gap-1.5 text-[11px] text-[#8B8B96]">
            <Camera className="h-3.5 w-3.5" />
            Finger snapping is not enabled from visual landmarks alone without audio transient fusion.
          </div>
        </div>
      </div>
    </div>
  );
};
