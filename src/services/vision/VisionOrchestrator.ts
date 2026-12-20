import {
  DEFAULT_VISION_SETTINGS,
  type CameraDeviceInfo,
  type CameraHardwareCapabilities,
  type CameraStatus,
  type DetectedObject,
  type GestureEvent,
  type OcrResult,
  type VisionAnalysisResponse,
  type VisionFrameSnapshot,
  type VisionModuleKey,
  type VisionRuntimeTelemetry,
  type VisionSettings,
  type VisionSphereSignal,
  type VisualChangeEvent,
  type VisualMemoryEntry,
} from '../../types/vision';
import { CameraManager } from './CameraManager';
import { FaceTrackingService, PoseTrackingService } from './FaceAndPoseService';
import { FrameCaptureService } from './FrameCaptureService';
import { HandGestureService } from './HandGestureService';
import {
  analyzeColorAndShape,
  ocrService,
  scanCodesFromImageData,
} from './LocalAnalyzers';
import { mediaPipeLoader } from './MediaPipeLoader';
import { answerLocalObjectQuestion, ObjectTrackingService } from './ObjectTrackingService';
import { buildSceneSummary, visualMemoryService } from './SceneAndMemoryService';
import { analyzeVisionFrame } from './visionClient';

const STORAGE_KEY = 'jarvis.visionSettings.v1';

const ALL_MODULES: VisionModuleKey[] = [
  'objectDetection',
  'objectTracking',
  'handTracking',
  'gestureRecognition',
  'faceDetection',
  'facialExpression',
  'poseTracking',
  'sceneUnderstanding',
  'ocr',
  'qrBarcode',
  'colorShape',
  'changeDetection',
];

function loadSavedSettings(): VisionSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_VISION_SETTINGS);
    const parsed = JSON.parse(raw) as Partial<VisionSettings>;
    return {
      ...DEFAULT_VISION_SETTINGS,
      ...parsed,
      camera: { ...DEFAULT_VISION_SETTINGS.camera, ...(parsed.camera ?? {}) },
      modules: { ...DEFAULT_VISION_SETTINGS.modules, ...(parsed.modules ?? {}) },
      // Always start periodic cloud uploads OFF on reload for privacy
      periodicCloudAnalysis: false,
    };
  } catch {
    return structuredClone(DEFAULT_VISION_SETTINGS);
  }
}

function saveSettings(settings: VisionSettings): void {
  try {
    // Strip transient periodic upload flag so it never auto-transmits after reload
    const toStore: VisionSettings = { ...settings, periodicCloudAnalysis: false };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toStore));
  } catch {
    // ignore storage errors
  }
}

function createEmptyTelemetry(): VisionRuntimeTelemetry {
  return {
    fps: 0,
    handFps: 0,
    avgLuminance: 0,
    lightingWarning: null,
    wasmSource: 'none',
    lastFrameProcessMs: 0,
    delegateUsed: 'N/A',
    resolutionActual: '—',
    activeModules: [],
    loadingModules: [],
    moduleErrors: {},
    framesProcessed: 0,
    cloudAnalysisActive: false,
    lastCloudAnalysisAtIso: null,
  };
}

function createEmptySnapshot(): VisionFrameSnapshot {
  return {
    timestampMs: 0,
    objects: [],
    disappearedObjects: [],
    hands: [],
    latestGesture: null,
    spatialManipulation: null,
    faces: [],
    poses: [],
    codes: [],
    colorShape: null,
    scene: null,
    changeScore: 0,
    recentChanges: [],
    telemetry: createEmptyTelemetry(),
  };
}

export interface VisionState {
  status: CameraStatus;
  error: string | null;
  devices: CameraDeviceInfo[];
  capabilities: CameraHardwareCapabilities;
  primaryStream: MediaStream | null;
  secondaryStream: MediaStream | null;
  secondaryError: string | null;
  settings: VisionSettings;
  snapshot: VisionFrameSnapshot;
  sphereSignal: VisionSphereSignal;
  ocrResult: OcrResult | null;
  ocrRunning: boolean;
  ocrError: string | null;
  lastCloudAnalysis: VisionAnalysisResponse | null;
  cloudError: string | null;
  visualMemory: VisualMemoryEntry[];
  permissionState: 'granted' | 'denied' | 'prompt' | 'unknown';
}

type StateListener = (state: VisionState) => void;
type GestureCallback = (event: GestureEvent) => void;

class VisionOrchestratorImpl {
  private cameraManager = new CameraManager();
  private frameCapture = new FrameCaptureService();
  private objectTracker = new ObjectTrackingService();
  private handService = new HandGestureService();
  private faceService = new FaceTrackingService();
  private poseService = new PoseTrackingService();

  private settings: VisionSettings =
    typeof window !== 'undefined' ? loadSavedSettings() : structuredClone(DEFAULT_VISION_SETTINGS);
  private snapshot: VisionFrameSnapshot = createEmptySnapshot();
  private sphereSignal: VisionSphereSignal = {
    cameraActive: false,
    handCount: 0,
    handCenter: null,
    gesturePulse: 0,
    lastGesture: 'None',
    analyzing: false,
  };

  private attachedVideo: HTMLVideoElement | null = null;
  private rafId: number | null = null;
  private loopRunning = false;
  private lastProcessTimeMs = 0;
  private lastFpsWindowStart = 0;
  private framesInWindow = 0;
  private handFramesInWindow = 0;
  private handFps = 0;
  private avgLuminance = 0;
  private lightingWarning: string | null = null;
  private frameCounter = 0;
  private lastMediaPipeTs = 0;

  private loadingModules = new Set<VisionModuleKey>();
  private moduleErrors: Partial<Record<VisionModuleKey, string>> = {};
  private recentChanges: VisualChangeEvent[] = [];

  private ocrResult: OcrResult | null = null;
  private ocrRunning = false;
  private ocrError: string | null = null;

  private lastCloudAnalysis: VisionAnalysisResponse | null = null;
  private cloudError: string | null = null;
  private cloudAnalyzing = false;
  private lastCloudAtIso: string | null = null;
  private periodicCloudTimer: ReturnType<typeof setInterval> | null = null;
  private secondaryError: string | null = null;
  private permissionState: 'granted' | 'denied' | 'prompt' | 'unknown' = 'unknown';

  private gesturePulse = 0;
  private lastGestureName: GestureEvent['gesture'] = 'None';
  private lastMemorySaveMs = 0;

  private listeners = new Set<StateListener>();
  private gestureListeners = new Set<GestureCallback>();

  constructor() {
    this.cameraManager.subscribe({
      onStatus: (status) => {
        if (status === 'active') {
          this.startLoop();
        } else {
          this.stopLoop();
          this.syncPeriodicCloudTimer();
        }
        this.emit();
      },
      onDevicesChanged: () => this.emit(),
      onStreamChanged: () => this.emit(),
      onCapabilitiesChanged: () => this.emit(),
    });
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  onGesture(cb: GestureCallback): () => void {
    this.gestureListeners.add(cb);
    return () => {
      this.gestureListeners.delete(cb);
    };
  }

  getState(): VisionState {
    const status = this.cameraManager.getStatus();
    const activeModules =
      status === 'active'
        ? ALL_MODULES.filter((k) => this.settings.modules[k])
        : [];
    return {
      status,
      error: this.cameraManager.getError(),
      devices: this.cameraManager.getDevices(),
      capabilities: this.cameraManager.getCapabilities(),
      primaryStream: this.cameraManager.getPrimaryStream(),
      secondaryStream: this.cameraManager.getSecondaryStream(),
      secondaryError: this.secondaryError,
      settings: this.settings,
      snapshot: {
        ...this.snapshot,
        telemetry: {
          ...this.snapshot.telemetry,
          activeModules,
          loadingModules: Array.from(this.loadingModules),
          moduleErrors: { ...this.moduleErrors },
          delegateUsed: mediaPipeLoader.getDelegateUsed(),
          wasmSource: mediaPipeLoader.getWasmSource(),
          handFps: this.handFps,
          avgLuminance: this.avgLuminance,
          lightingWarning: this.lightingWarning,
          resolutionActual: this.cameraManager.getActualResolutionLabel(),
          cloudAnalysisActive: this.cloudAnalyzing,
          lastCloudAnalysisAtIso: this.lastCloudAtIso,
        },
      },
      sphereSignal: {
        ...this.sphereSignal,
        cameraActive: status === 'active',
        analyzing: this.cloudAnalyzing || this.ocrRunning,
        gesturePulse: this.gesturePulse,
        lastGesture: this.lastGestureName,
      },
      ocrResult: this.ocrResult,
      ocrRunning: this.ocrRunning,
      ocrError: this.ocrError,
      lastCloudAnalysis: this.lastCloudAnalysis,
      cloudError: this.cloudError,
      visualMemory: visualMemoryService.getEntries(),
      permissionState: this.permissionState,
    };
  }

  private emit(): void {
    const state = this.getState();
    for (const l of this.listeners) {
      l(state);
    }
  }

  attachVideoElement(video: HTMLVideoElement | null): void {
    this.attachedVideo = video;
    if (video && this.cameraManager.getStatus() === 'active' && !this.loopRunning) {
      this.startLoop();
    }
  }

  detachVideoElement(video: HTMLVideoElement): void {
    if (this.attachedVideo === video) {
      this.attachedVideo = null;
    }
  }

  async refreshDevices(): Promise<CameraDeviceInfo[]> {
    this.permissionState = await this.cameraManager.queryPermissionState();
    const list = await this.cameraManager.enumerateCameras();
    // Clear stale saved primaryDeviceId when cameras are visible and saved ID no longer exists
    if (
      this.settings.camera.primaryDeviceId &&
      list.length > 0 &&
      !list.some((d) => d.deviceId === this.settings.camera.primaryDeviceId)
    ) {
      this.settings = {
        ...this.settings,
        camera: { ...this.settings.camera, primaryDeviceId: '' },
      };
      saveSettings(this.settings);
    }
    this.emit();
    return list;
  }

  async startCamera(deviceIdOverride?: string): Promise<boolean> {
    if (deviceIdOverride !== undefined) {
      this.settings = {
        ...this.settings,
        camera: { ...this.settings.camera, primaryDeviceId: deviceIdOverride },
      };
      saveSettings(this.settings);
    }
    this.moduleErrors = {};
    this.recentChanges = [];
    this.objectTracker.reset();
    this.handService.reset();
    this.faceService.reset();
    this.poseService.reset();
    this.frameCapture.resetChangeBaseline();

    const result = await this.cameraManager.startPrimary(this.settings.camera);
    this.permissionState = await this.cameraManager.queryPermissionState();
    if (result.ok) {
      if (result.usedFallbackDevice) {
        this.settings = {
          ...this.settings,
          camera: {
            ...this.settings.camera,
            primaryDeviceId: result.actualDeviceId || '',
          },
        };
        saveSettings(this.settings);
      }
      this.syncPeriodicCloudTimer();
      this.emit();
      return true;
    }
    this.emit();
    return false;
  }

  pauseCamera(): void {
    this.cameraManager.pause();
    this.syncPeriodicCloudTimer();
    this.emit();
  }

  resumeCamera(): void {
    this.cameraManager.resume();
    this.syncPeriodicCloudTimer();
    this.emit();
  }

  async startSecondaryCamera(deviceId: string): Promise<void> {
    this.secondaryError = null;
    if (!deviceId) {
      this.cameraManager.stopSecondary();
      this.updateCameraSettings({ secondaryDeviceId: '' });
      return;
    }
    const res = await this.cameraManager.startSecondary(deviceId, this.settings.camera);
    if (!res.ok) {
      this.secondaryError = res.error;
    } else {
      this.updateCameraSettings({ secondaryDeviceId: deviceId });
    }
    this.emit();
  }

  stopSecondaryCamera(): void {
    this.secondaryError = null;
    this.cameraManager.stopSecondary();
    this.updateCameraSettings({ secondaryDeviceId: '' });
    this.emit();
  }

  stopAll(): void {
    this.stopLoop();
    this.clearPeriodicCloudTimer();
    this.settings = { ...this.settings, periodicCloudAnalysis: false };
    this.cameraManager.stopAll();
    this.frameCapture.dispose();
    this.objectTracker.reset();
    this.handService.reset();
    this.faceService.reset();
    this.poseService.reset();
    mediaPipeLoader.disposeAll();
    void ocrService.terminate();
    this.snapshot = createEmptySnapshot();
    this.gesturePulse = 0;
    this.sphereSignal = {
      cameraActive: false,
      handCount: 0,
      handCenter: null,
      gesturePulse: 0,
      lastGesture: 'None',
      analyzing: false,
    };
    this.emit();
  }

  updateSettings(patch: Partial<VisionSettings>): void {
    this.settings = {
      ...this.settings,
      ...patch,
      camera: patch.camera ? { ...this.settings.camera, ...patch.camera } : this.settings.camera,
      modules: patch.modules ? { ...this.settings.modules, ...patch.modules } : this.settings.modules,
    };
    saveSettings(this.settings);
    this.syncPeriodicCloudTimer();
    this.emit();
  }

  updateCameraSettings(patch: Partial<VisionSettings['camera']>): void {
    const nextCamera = { ...this.settings.camera, ...patch };
    this.settings = { ...this.settings, camera: nextCamera };
    saveSettings(this.settings);
    if (this.cameraManager.getStatus() === 'active') {
      void this.cameraManager.applyHardwareAdjustments(nextCamera);
    }
    this.emit();
  }

  toggleModule(key: VisionModuleKey, enabled: boolean): void {
    this.settings = {
      ...this.settings,
      modules: { ...this.settings.modules, [key]: enabled },
    };
    if (!enabled) {
      delete this.moduleErrors[key];
      if (key === 'objectDetection' || key === 'objectTracking') {
        this.objectTracker.reset();
        this.snapshot = { ...this.snapshot, objects: [], disappearedObjects: [] };
      }
      if (key === 'handTracking' || key === 'gestureRecognition') {
        this.handService.reset();
        this.snapshot = {
          ...this.snapshot,
          hands: [],
          latestGesture: null,
          spatialManipulation: null,
        };
        this.sphereSignal = { ...this.sphereSignal, handCount: 0, handCenter: null };
      }
      if (key === 'faceDetection' || key === 'facialExpression') {
        this.faceService.reset();
        this.snapshot = { ...this.snapshot, faces: [] };
      }
      if (key === 'poseTracking') {
        this.poseService.reset();
        this.snapshot = { ...this.snapshot, poses: [] };
      }
      if (key === 'qrBarcode') {
        this.snapshot = { ...this.snapshot, codes: [] };
      }
      if (key === 'colorShape') {
        this.snapshot = { ...this.snapshot, colorShape: null };
      }
      if (key === 'sceneUnderstanding') {
        this.snapshot = { ...this.snapshot, scene: null };
      }
    }
    saveSettings(this.settings);
    this.emit();
  }

  clearVisualMemory(keepPinned = false): void {
    visualMemoryService.clear(keepPinned);
    this.recentChanges = [];
    this.snapshot = { ...this.snapshot, recentChanges: [] };
    this.emit();
  }

  togglePinVisualMemory(id: string): void {
    visualMemoryService.togglePin(id);
    this.emit();
  }

  clearOcr(): void {
    this.ocrResult = null;
    this.ocrError = null;
    this.emit();
  }

  async runOcrSnapshot(): Promise<OcrResult | null> {
    if (!this.attachedVideo || this.cameraManager.getStatus() !== 'active') {
      this.ocrError = 'Start the camera first to scan text.';
      this.emit();
      return null;
    }
    this.ocrRunning = true;
    this.ocrError = null;
    this.emit();

    try {
      const snap = this.frameCapture.exportSnapshotDataUrl(this.attachedVideo, {
        maxWidth: 1280,
        quality: 0.9,
        mirror: false,
      });
      if (!snap) {
        throw new Error('Video frame is not ready yet.');
      }
      const res = await ocrService.recognizeImage(snap.dataUrl, this.settings.ocrLanguage);
      this.ocrResult = res;
      if (res.text) {
        visualMemoryService.addEntry({
          summary: `OCR read ${res.wordCount} word${res.wordCount === 1 ? '' : 's'} (${res.confidence}% conf.)`,
          objects: this.snapshot.objects.map((o) => o.label).slice(0, 5),
          sceneHint: this.snapshot.scene?.environmentHint ?? 'document view',
          ocrSnippet: res.text.slice(0, 180),
          source: 'local',
        });
      }
      return res;
    } catch (err) {
      this.ocrError = err instanceof Error ? err.message : 'OCR failed.';
      return null;
    } finally {
      this.ocrRunning = false;
      this.emit();
    }
  }

  getLocalVisionContext(): string {
    const parts: string[] = [];
    if (this.snapshot.scene) {
      parts.push(`Environment hint: ${this.snapshot.scene.environmentHint} (${this.snapshot.scene.lighting}).`);
      parts.push(`Scene: ${this.snapshot.scene.description}`);
    }
    if (this.snapshot.objects.length > 0) {
      const items = this.snapshot.objects
        .slice(0, 8)
        .map((o) => `${o.label} at ${o.positionLabel} (${Math.round(o.confidence * 100)}%, ${o.movementState ?? 'seen'})`)
        .join('; ');
      parts.push(`Tracked objects: ${items}`);
    }
    if (this.snapshot.hands.length > 0) {
      const h = this.snapshot.hands
        .map((hand) => `${hand.handedness} hand: ${hand.gesture}`)
        .join('; ');
      parts.push(`Hands: ${h}`);
    }
    if (this.ocrResult?.text) {
      parts.push(`Latest OCR text snippet: "${this.ocrResult.text.slice(0, 260)}"`);
    }
    const mem = visualMemoryService.getContextBlockForPrompt(4);
    if (mem) {
      parts.push(`Recent visual timeline:\n${mem}`);
    }
    return parts.join('\n');
  }

  answerLocalQuestion(question: string): string | null {
    return answerLocalObjectQuestion(question, this.snapshot.objects);
  }

  async analyzeCurrentFrameWithCloud(prompt: string): Promise<VisionAnalysisResponse | null> {
    if (!this.attachedVideo || this.cameraManager.getStatus() !== 'active') {
      this.cloudError = 'Start the camera first to capture a snapshot for vision analysis.';
      this.emit();
      return null;
    }
    if (this.cloudAnalyzing) return null;

    this.cloudAnalyzing = true;
    this.cloudError = null;
    this.emit();

    try {
      const maxWidth =
        this.settings.processingQuality === 'eco'
          ? 640
          : this.settings.processingQuality === 'high'
            ? 1280
            : 960;
      const snap = this.frameCapture.exportSnapshotDataUrl(this.attachedVideo, {
        maxWidth,
        quality: 0.8,
        mirror: false,
      });
      if (!snap) {
        throw new Error('Camera frame is not ready yet.');
      }

      const response = await analyzeVisionFrame({
        prompt: prompt.trim() || 'Describe what is clearly visible in this frame. Be concise and note any uncertainty.',
        imageDataUrl: snap.dataUrl,
        localContext: this.getLocalVisionContext(),
      });

      this.lastCloudAnalysis = response;
      this.lastCloudAtIso = response.timestampIso;
      visualMemoryService.addEntry({
        summary: response.text.slice(0, 220),
        objects: this.snapshot.objects.map((o) => o.label).slice(0, 6),
        sceneHint: this.snapshot.scene?.environmentHint ?? 'cloud analysis',
        source: 'cloud-vqa',
      });
      return response;
    } catch (err) {
      this.cloudError = err instanceof Error ? err.message : 'Vision analysis request failed.';
      return null;
    } finally {
      this.cloudAnalyzing = false;
      this.emit();
    }
  }

  private clearPeriodicCloudTimer(): void {
    if (this.periodicCloudTimer) {
      clearInterval(this.periodicCloudTimer);
      this.periodicCloudTimer = null;
    }
  }

  private syncPeriodicCloudTimer(): void {
    this.clearPeriodicCloudTimer();
    if (
      this.settings.periodicCloudAnalysis &&
      this.cameraManager.getStatus() === 'active'
    ) {
      const ms = Math.max(5, Math.min(60, this.settings.periodicCloudIntervalSec)) * 1000;
      this.periodicCloudTimer = setInterval(() => {
        if (this.cameraManager.getStatus() === 'active' && !this.cloudAnalyzing) {
          void this.analyzeCurrentFrameWithCloud(
            'Briefly note what is visible and whether anything notable changed.',
          );
        }
      }, ms);
    }
  }

  private startLoop(): void {
    if (this.loopRunning) return;
    this.loopRunning = true;
    this.lastFpsWindowStart = performance.now();
    this.framesInWindow = 0;

    const tick = async () => {
      if (!this.loopRunning) return;
      const now = performance.now();
      const targetIntervalMs = 1000 / Math.max(1, Math.min(15, this.settings.sampleRateHz));

      // Decay gesture pulse smoothly
      if (this.gesturePulse > 0) {
        this.gesturePulse = Math.max(0, this.gesturePulse - 0.045);
      }

      if (
        this.attachedVideo &&
        this.attachedVideo.readyState >= 2 &&
        now - this.lastProcessTimeMs >= targetIntervalMs
      ) {
        this.lastProcessTimeMs = now;
        await this.processFrame(this.attachedVideo, now);
      }

      if (this.loopRunning) {
        this.rafId = requestAnimationFrame(() => {
          void tick();
        });
      }
    };

    this.rafId = requestAnimationFrame(() => {
      void tick();
    });
  }

  private stopLoop(): void {
    this.loopRunning = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private pushChanges(newEvents: VisualChangeEvent[]): void {
    if (newEvents.length === 0) return;
    this.recentChanges = [...newEvents, ...this.recentChanges].slice(0, 14);
  }

  private async processFrame(video: HTMLVideoElement, nowMs: number): Promise<void> {
    const startMs = performance.now();
    const modules = this.settings.modules;
    const mirror = this.settings.camera.mirror;
    const ts = Math.max(this.lastMediaPipeTs + 1, Math.floor(nowMs));
    this.lastMediaPipeTs = ts;
    this.frameCounter++;

    const effectiveQuality =
      this.settings.performanceMode === 'performance'
        ? 'eco'
        : this.settings.performanceMode === 'balanced'
          ? 'balanced'
          : this.settings.processingQuality;
    const sampleWidth =
      effectiveQuality === 'eco'
        ? 240
        : effectiveQuality === 'high'
          ? 400
          : 320;
    const imgData = this.frameCapture.captureImageData(video, sampleWidth, mirror);

    let objects = this.snapshot.objects;
    let disappearedObjects = this.snapshot.disappearedObjects;
    let hands = this.snapshot.hands;
    let latestGesture = this.snapshot.latestGesture;
    let spatialManipulation = this.snapshot.spatialManipulation;
    let faces = this.snapshot.faces;
    let poses = this.snapshot.poses;
    let codes = this.snapshot.codes;
    let colorShape = this.snapshot.colorShape;
    let changeScore = this.snapshot.changeScore;

    const frameEvents: VisualChangeEvent[] = [];

    // 1) Lightweight pixel scene-change delta + lighting quality check
    if (imgData) {
      let lumSum = 0;
      const px = imgData.data;
      const stride = 16;
      let samples = 0;
      for (let i = 0; i < px.length; i += 4 * stride) {
        lumSum += px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
        samples++;
      }
      this.avgLuminance = samples > 0 ? Math.round(lumSum / samples) : 0;
      this.lightingWarning =
        this.avgLuminance < 38
          ? 'Low light detected — hand tracking accuracy may drop. Increase lighting.'
          : this.avgLuminance > 235
            ? 'Scene is overexposed — reduce glare behind your hands.'
            : null;
    }

    if (modules.changeDetection && imgData) {
      changeScore = this.frameCapture.computeSceneChangeScore(imgData);
      if (changeScore > 0.36 && this.frameCounter % 4 === 0) {
        frameEvents.push({
          id: `chg-sc-${ts}`,
          kind: 'scene_shift',
          summary: `Significant visual change detected (${Math.round(changeScore * 100)}%)`,
          severity: changeScore,
          timestampIso: new Date().toISOString(),
        });
      }
    }

    // 2) Hand tracking & 24-gesture classifier runs FIRST so object model download never blocks hands
    if (modules.handTracking) {
      try {
        this.loadingModules.add('handTracking');
        const landmarker = await mediaPipeLoader.getHandLandmarker();
        this.loadingModules.delete('handTracking');
        delete this.moduleErrors.handTracking;
        const result = landmarker.detectForVideo(video, ts);
        this.handFramesInWindow++;
        const rawHands = (result.landmarks ?? []).map((landmarks, idx) => {
          const cat = result.handednesses?.[idx]?.[0];
          const rawLabel = cat?.categoryName === 'Left' || cat?.categoryName === 'Right'
            ? cat.categoryName
            : 'Unknown';
          return {
            landmarks: landmarks.map((p) => ({ x: p.x, y: p.y, z: p.z })),
            handedness: rawLabel as 'Left' | 'Right' | 'Unknown',
            confidence: Number((cat?.score ?? 0.5).toFixed(2)),
          };
        });

        const processed = this.handService.processHands(
          rawHands,
          nowMs,
          mirror,
          modules.gestureRecognition,
          {
            sensitivity: this.settings.gestureSensitivity,
            cooldownMs: this.settings.gestureCooldownMs,
            confidenceMin: this.settings.gestureConfidenceMin,
            calibrationScale: this.settings.gestureCalibrationScale,
            disabledGestures: this.settings.disabledGestures,
          },
        );
        hands = processed.hands;
        spatialManipulation = processed.spatialManipulation;
        if (processed.entered) {
          frameEvents.push({
            id: `chg-hi-${ts}`,
            kind: 'hand_entered',
            summary: 'Hand entered frame',
            severity: 0.35,
            timestampIso: new Date().toISOString(),
          });
        }
        if (processed.exited) {
          frameEvents.push({
            id: `chg-ho-${ts}`,
            kind: 'hand_left',
            summary: 'Hand left frame',
            severity: 0.25,
            timestampIso: new Date().toISOString(),
          });
        }
        if (processed.gestureEvent) {
          latestGesture = processed.gestureEvent;
          this.lastGestureName = processed.gestureEvent.gesture;
          this.gesturePulse = 1;
          for (const cb of this.gestureListeners) {
            cb(processed.gestureEvent);
          }
        }
        this.sphereSignal = {
          ...this.sphereSignal,
          handCount: hands.length,
          handCenter: hands[0]?.center ?? null,
          gesturePulse: this.gesturePulse,
          lastGesture: this.lastGestureName,
        };
      } catch (err) {
        this.loadingModules.delete('handTracking');
        this.moduleErrors.handTracking =
          err instanceof Error ? err.message : 'Hand tracking failed to load.';
      }
    }

    // 3) Object detection + persistent temporary-ID tracking (isolated so failure never affects hand tracking)
    const objStride = effectiveQuality === 'eco' ? 3 : effectiveQuality === 'high' ? 1 : 2;
    if (modules.objectDetection && this.frameCounter % objStride === 0) {
      try {
        this.loadingModules.add('objectDetection');
        const detector = await mediaPipeLoader.getObjectDetector(this.settings.confidenceThreshold);
        this.loadingModules.delete('objectDetection');
        delete this.moduleErrors.objectDetection;
        const result = detector.detectForVideo(video, ts);
        const vw = Math.max(1, video.videoWidth);
        const vh = Math.max(1, video.videoHeight);

        const raw: DetectedObject[] = (result.detections ?? []).map((det, idx) => {
          const cat = det.categories?.[0];
          const bb = det.boundingBox;
          const rawX = (bb?.originX ?? 0) / vw;
          const rawW = (bb?.width ?? 0) / vw;
          const x = mirror ? Math.max(0, 1 - rawX - rawW) : Math.max(0, rawX);
          const y = Math.max(0, (bb?.originY ?? 0) / vh);
          const width = Math.min(1 - x, Math.max(0.01, rawW));
          const height = Math.min(1 - y, Math.max(0.01, (bb?.height ?? 0) / vh));
          return {
            id: `obj-${idx}`,
            label: cat?.categoryName || 'object',
            confidence: Number((cat?.score ?? 0).toFixed(2)),
            bbox: { x, y, width, height },
            positionLabel: 'center',
            relativeSize: Number((width * height).toFixed(3)),
          };
        });

        if (modules.objectTracking) {
          const tracked = this.objectTracker.update(raw, nowMs, this.settings.trackingStability);
          objects = tracked.objects;
          disappearedObjects = tracked.disappeared;
          frameEvents.push(...tracked.events);
        } else {
          objects = raw;
          disappearedObjects = [];
        }
      } catch (err) {
        this.loadingModules.delete('objectDetection');
        this.moduleErrors.objectDetection =
          err instanceof Error ? err.message : 'Object detection failed to load.';
      }
    }

    // 4) Face detection & uncertain expression estimates (opt-in OFF by default)
    if (modules.faceDetection && this.frameCounter % 2 === 0) {
      try {
        this.loadingModules.add('faceDetection');
        const faceModel = await mediaPipeLoader.getFaceLandmarker();
        this.loadingModules.delete('faceDetection');
        delete this.moduleErrors.faceDetection;
        const result = faceModel.detectForVideo(video, ts);
        faces = this.faceService.process(result, modules.facialExpression);
        if (mirror) {
          faces = faces.map((f) => ({
            ...f,
            bbox: { ...f.bbox, x: Math.max(0, 1 - f.bbox.x - f.bbox.width) },
            headYawDeg: -f.headYawDeg,
          }));
        }
      } catch (err) {
        this.loadingModules.delete('faceDetection');
        this.moduleErrors.faceDetection =
          err instanceof Error ? err.message : 'Face detector failed to load.';
      }
    }

    // 5) Pose tracking (opt-in OFF by default)
    if (modules.poseTracking && this.frameCounter % 2 === 0) {
      try {
        this.loadingModules.add('poseTracking');
        const poseModel = await mediaPipeLoader.getPoseLandmarker();
        this.loadingModules.delete('poseTracking');
        delete this.moduleErrors.poseTracking;
        const result = poseModel.detectForVideo(video, ts);
        poses = this.poseService.process(result);
        if (mirror) {
          poses = poses.map((p) => ({
            ...p,
            landmarks: p.landmarks.map((pt) => ({ ...pt, x: 1 - pt.x })),
          }));
        }
      } catch (err) {
        this.loadingModules.delete('poseTracking');
        this.moduleErrors.poseTracking =
          err instanceof Error ? err.message : 'Pose detector failed to load.';
      }
    }

    // 6) Colour & shape analysis (every 6th sampled frame)
    if (modules.colorShape && imgData && this.frameCounter % 6 === 1) {
      colorShape = analyzeColorAndShape(imgData);
    }

    // 7) QR & barcode decoding (every 5th sampled frame)
    if (modules.qrBarcode && imgData && this.frameCounter % 5 === 2) {
      codes = await scanCodesFromImageData(imgData, mirror ? null : video);
    }

    // 8) Local grounded scene understanding
    const scene = modules.sceneUnderstanding
      ? buildSceneSummary({ objects, colorShape, faces, poses })
      : null;

    this.pushChanges(frameEvents);

    // Record compact temporary visual-memory note at most every 12 seconds when scene shifts or objects change
    if (
      scene &&
      nowMs - this.lastMemorySaveMs > 12_000 &&
      (objects.length > 0 || frameEvents.some((e) => e.kind === 'scene_shift'))
    ) {
      this.lastMemorySaveMs = nowMs;
      visualMemoryService.addEntry({
        summary: scene.description,
        objects: objects.map((o) => o.label).slice(0, 6),
        sceneHint: scene.environmentHint,
        source: 'local',
      });
    }

    const elapsedMs = Math.round(performance.now() - startMs);
    this.framesInWindow++;
    const windowElapsed = nowMs - this.lastFpsWindowStart;
    let fps = this.snapshot.telemetry.fps;
    if (windowElapsed >= 1000) {
      fps = Math.round((this.framesInWindow * 1000) / windowElapsed);
      this.handFps = Math.round((this.handFramesInWindow * 1000) / windowElapsed);
      this.framesInWindow = 0;
      this.handFramesInWindow = 0;
      this.lastFpsWindowStart = nowMs;
    }

    this.snapshot = {
      timestampMs: nowMs,
      objects,
      disappearedObjects,
      hands,
      latestGesture,
      spatialManipulation,
      faces,
      poses,
      codes,
      colorShape,
      scene,
      changeScore: Number(changeScore.toFixed(3)),
      recentChanges: this.recentChanges,
      telemetry: {
        fps,
        handFps: this.handFps,
        avgLuminance: this.avgLuminance,
        lightingWarning: this.lightingWarning,
        wasmSource: mediaPipeLoader.getWasmSource(),
        lastFrameProcessMs: elapsedMs,
        delegateUsed: mediaPipeLoader.getDelegateUsed(),
        resolutionActual: this.cameraManager.getActualResolutionLabel(),
        activeModules: ALL_MODULES.filter((k) => modules[k]),
        loadingModules: Array.from(this.loadingModules),
        moduleErrors: { ...this.moduleErrors },
        framesProcessed: this.frameCounter,
        cloudAnalysisActive: this.cloudAnalyzing,
        lastCloudAnalysisAtIso: this.lastCloudAtIso,
      },
    };

    this.emit();
  }
}

export const visionOrchestrator = new VisionOrchestratorImpl();
