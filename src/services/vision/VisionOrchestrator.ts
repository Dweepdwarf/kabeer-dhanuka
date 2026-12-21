import {
  DEFAULT_VISION_SETTINGS,
  type CameraDeviceInfo,
  type CameraHardwareCapabilities,
  type CameraStatus,
  type ContinuousCameraState,
  type DetectedAnimal,
  type DetectedObject,
  type GestureEvent,
  type OcrResult,
  type RecognizedFaceMatch,
  type VisionAnalysisResponse,
  type VisionFrameSnapshot,
  type VisionModuleKey,
  type VisionRuntimeTelemetry,
  type VisionSettings,
  type VisionSphereSignal,
  type VisualChangeEvent,
  type VisualMemoryEntry,
} from '../../types/vision';
import { AnimalRecognitionService } from './AnimalRecognitionService';
import { CameraManager } from './CameraManager';
import { FaceTrackingService, PoseTrackingService } from './FaceAndPoseService';
import { faceRecognitionService } from './FaceRecognitionService';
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
  'animalRecognition',
  'handTracking',
  'gestureRecognition',
  'faceDetection',
  'faceRecognition',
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
    animals: [],
    hands: [],
    latestGesture: null,
    faces: [],
    recognizedFaces: [],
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
  continuousState: ContinuousCameraState;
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
  private animalService = new AnimalRecognitionService();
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
  private headlessVideo: HTMLVideoElement | null = null;
  private lastFaceLandmarks: Array<{ x: number; y: number; z?: number }> | null = null;
  private rafId: number | null = null;
  private loopRunning = false;
  private lastProcessTimeMs = 0;
  private lastFpsWindowStart = 0;
  private framesInWindow = 0;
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
  private lastCapturedFrame: { dataUrl: string; capturedAtMs: number; width: number; height: number } | null = null;
  private lastValidContextAtMs: number | null = null;

  private listeners = new Set<StateListener>();
  private gestureListeners = new Set<GestureCallback>();

  constructor() {
    this.cameraManager.subscribe({
      onStatus: (status) => {
        if (status === 'active') {
          this.ensureHeadlessVideo();
          this.startLoop();
        } else {
          this.stopLoop();
          if (status !== 'paused') {
            this.disposeHeadlessVideo();
          }
          this.syncPeriodicCloudTimer();
        }
        this.emit();
      },
      onDevicesChanged: () => this.emit(),
      onStreamChanged: (stream) => {
        this.syncHeadlessVideoStream(stream);
        this.emit();
      },
      onCapabilitiesChanged: () => this.emit(),
    });
  }

  private ensureHeadlessVideo(): HTMLVideoElement | null {
    if (typeof document === 'undefined') return null;
    if (!this.headlessVideo) {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.setAttribute('aria-hidden', 'true');
      video.style.position = 'fixed';
      video.style.width = '1px';
      video.style.height = '1px';
      video.style.opacity = '0';
      video.style.pointerEvents = 'none';
      video.style.left = '-9999px';
      video.style.top = '-9999px';
      document.body?.appendChild(video);
      this.headlessVideo = video;
    }
    this.syncHeadlessVideoStream(this.cameraManager.getPrimaryStream());
    return this.headlessVideo;
  }

  private syncHeadlessVideoStream(stream: MediaStream | null): void {
    if (!this.headlessVideo) return;
    if (this.headlessVideo.srcObject !== stream) {
      this.headlessVideo.srcObject = stream;
      if (stream) {
        void this.headlessVideo.play().catch(() => {});
      }
    }
  }

  private disposeHeadlessVideo(): void {
    if (!this.headlessVideo) return;
    try {
      this.headlessVideo.pause();
      this.headlessVideo.srcObject = null;
      this.headlessVideo.remove();
    } catch {
      // ignore cleanup errors
    }
    this.headlessVideo = null;
  }

  private getActiveVideoElement(): HTMLVideoElement | null {
    if (this.attachedVideo && this.attachedVideo.isConnected && this.attachedVideo.readyState >= 2) {
      return this.attachedVideo;
    }
    if (this.headlessVideo && this.headlessVideo.isConnected && this.headlessVideo.readyState >= 2) {
      return this.headlessVideo;
    }
    return this.attachedVideo || this.headlessVideo;
  }

  getContinuousState(): ContinuousCameraState {
    const status = this.cameraManager.getStatus();
    if (status === 'error') return 'ERROR';
    if (status === 'requesting') return 'STARTING';
    if (status === 'paused') return 'PAUSED';
    if (status === 'active') {
      if (this.cloudAnalyzing || this.ocrRunning) return 'ANALYSING';
      return 'ACTIVE';
    }
    return 'OFF';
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
    const continuousState = this.getContinuousState();
    const activeModules =
      status === 'active'
        ? ALL_MODULES.filter((k) => this.settings.modules[k])
        : [];
    return {
      status,
      continuousState,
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

  setPreviewVisible(visible: boolean): void {
    this.settings = {
      ...this.settings,
      camera: { ...this.settings.camera, previewVisible: visible },
    };
    saveSettings(this.settings);
    this.emit();
  }

  pauseCamera(): void {
    this.cameraManager.pause();
    this.syncPeriodicCloudTimer();
    this.emit();
  }

  resumeCamera(): void {
    this.cameraManager.resume();
    this.ensureHeadlessVideo();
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
    this.disposeHeadlessVideo();
    this.clearPeriodicCloudTimer();
    this.settings = { ...this.settings, periodicCloudAnalysis: false };
    this.cameraManager.stopAll();
    this.frameCapture.dispose();
    this.objectTracker.reset();
    this.animalService.reset();
    this.handService.reset();
    this.faceService.reset();
    this.lastFaceLandmarks = null;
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
        this.animalService.reset();
        this.snapshot = { ...this.snapshot, objects: [], disappearedObjects: [], animals: [] };
      }
      if (key === 'animalRecognition') {
        this.animalService.reset();
        this.snapshot = { ...this.snapshot, animals: [] };
      }
      if (key === 'handTracking' || key === 'gestureRecognition') {
        this.handService.reset();
        this.snapshot = { ...this.snapshot, hands: [], latestGesture: null };
        this.sphereSignal = { ...this.sphereSignal, handCount: 0, handCenter: null };
      }
      if (key === 'faceDetection' || key === 'facialExpression') {
        this.faceService.reset();
        this.lastFaceLandmarks = null;
        this.snapshot = { ...this.snapshot, faces: [], recognizedFaces: [] };
      }
      if (key === 'faceRecognition') {
        this.snapshot = { ...this.snapshot, recognizedFaces: [] };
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
    const activeVideo = this.getActiveVideoElement();
    if (!activeVideo || this.cameraManager.getStatus() !== 'active') {
      this.ocrError = 'Start the camera first to scan text.';
      this.emit();
      return null;
    }
    this.ocrRunning = true;
    this.ocrError = null;
    this.emit();

    try {
      const snap = this.frameCapture.exportSnapshotDataUrl(activeVideo, {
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

  private countRaisedFingers(landmarks: Array<{ x: number; y: number; z?: number }>): number | null {
    if (!Array.isArray(landmarks) || landmarks.length < 21) return null;
    const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      Math.hypot(a.x - b.x, a.y - b.y);
    const wrist = landmarks[0];
    let count = 0;
    const fingerSpecs: Array<[number, number, number]> = [
      [8, 6, 5],   // index
      [12, 10, 9], // middle
      [16, 14, 13],// ring
      [20, 18, 17],// pinky
    ];
    for (const [tip, pip, mcp] of fingerSpecs) {
      if (dist(landmarks[tip], wrist) > dist(landmarks[pip], wrist) * 1.07 &&
          dist(landmarks[tip], wrist) > dist(landmarks[mcp], wrist) * 1.18) {
        count++;
      }
    }
    const palmCenter = {
      x: (landmarks[0].x + landmarks[5].x + landmarks[17].x) / 3,
      y: (landmarks[0].y + landmarks[5].y + landmarks[17].y) / 3,
    };
    if (
      dist(landmarks[4], palmCenter) > dist(landmarks[2], palmCenter) * 1.25 &&
      dist(landmarks[4], landmarks[5]) > dist(landmarks[3], landmarks[5]) * 1.08
    ) {
      count++;
    }
    return count;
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
        .map((hand) => {
          const fingers = this.countRaisedFingers(hand.landmarks);
          const fingerText = fingers !== null ? `, ~${fingers} finger${fingers === 1 ? '' : 's'} raised` : '';
          return `${hand.handedness} hand: ${hand.gesture}${fingerText}`;
        })
        .join('; ');
      parts.push(`Hands: ${h}`);
    }
    if (this.snapshot.animals.length > 0) {
      const a = this.snapshot.animals
        .slice(0, 6)
        .map((an) => `${an.species} at ${an.positionLabel} (${Math.round(an.confidence * 100)}%, ${an.uncertainty}, ${an.movementState})`)
        .join('; ');
      parts.push(`Detected animals: ${a}`);
    }
    if (this.snapshot.recognizedFaces.length > 0) {
      const rf = this.snapshot.recognizedFaces
        .slice(0, 4)
        .map((m) => (m.isKnown ? `${m.label} (local match ${Math.round(m.similarity * 100)}%)` : 'Unknown person'))
        .join('; ');
      parts.push(`Local face recognition (never uploaded): ${rf}`);
    }
    if (this.snapshot.faces.length > 0) {
      const f = this.snapshot.faces
        .slice(0, 3)
        .map((face) => {
          const expr = face.topExpression
            ? `, tentative expression: ${face.topExpression.label.toLowerCase()} (${Math.round(face.topExpression.score * 100)}%)`
            : '';
          return `${face.headDirection}${expr}`;
        })
        .join('; ');
      parts.push(`Faces (${this.snapshot.faces.length}): ${f}`);
    }
    if (this.snapshot.poses.length > 0) {
      const p = this.snapshot.poses
        .slice(0, 2)
        .map((pose) => `${pose.activityEstimate} (${pose.bodyOrientation}, ${pose.activityConfidence} conf.)`)
        .join('; ');
      parts.push(`Pose: ${p}`);
    }
    if (this.snapshot.colorShape?.dominantColors?.length) {
      const cols = this.snapshot.colorShape.dominantColors
        .slice(0, 3)
        .map((c) => `${c.name.toLowerCase()} (${Math.round(c.percentage)}%)`)
        .join(', ');
      parts.push(`Dominant colors: ${cols}`);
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

  hasRecentVisualContext(maxAgeMs = 180_000): boolean {
    if (this.cameraManager.getStatus() === 'active') return true;
    if (this.lastValidContextAtMs !== null && Date.now() - this.lastValidContextAtMs <= maxAgeMs) {
      return true;
    }
    const entries = visualMemoryService.getEntries();
    if (entries.length === 0) return false;
    const latestMs = Date.parse(entries[0].timestampIso);
    return Number.isFinite(latestMs) && Date.now() - latestMs <= maxAgeMs;
  }

  captureVisionContextForChat(options?: {
    maxWidth?: number;
    quality?: number;
    skipIfFreshMs?: number;
  }): {
    cameraState: 'active' | 'inactive' | 'paused' | 'error';
    hasActiveStream: boolean;
    activeDetectors: string[];
    localContext: string;
    visualContextAgeMs: number | null;
    imageDataUrl: string | null;
    reusedFrame: boolean;
  } {
    const rawStatus = this.cameraManager.getStatus();
    const cameraState: 'active' | 'inactive' | 'paused' | 'error' =
      rawStatus === 'active'
        ? 'active'
        : rawStatus === 'paused'
          ? 'paused'
          : rawStatus === 'error'
            ? 'error'
            : 'inactive';
    const hasActiveStream = cameraState === 'active' && Boolean(this.cameraManager.getPrimaryStream());
    const activeDetectors = hasActiveStream
      ? ALL_MODULES.filter((k) => this.settings.modules[k])
      : [];
    const localContext = this.getLocalVisionContext();
    if (localContext) {
      this.lastValidContextAtMs = Date.now();
    }

    let imageDataUrl: string | null = null;
    let reusedFrame = false;
    const skipFreshMs = options?.skipIfFreshMs ?? 1500;
    const now = Date.now();

    const activeVideo = this.getActiveVideoElement();
    if (hasActiveStream && activeVideo && this.isVideoFrameReady(activeVideo)) {
      if (this.lastCapturedFrame && now - this.lastCapturedFrame.capturedAtMs <= skipFreshMs) {
        imageDataUrl = this.lastCapturedFrame.dataUrl;
        reusedFrame = true;
      } else {
        const snap = this.frameCapture.exportSnapshotDataUrl(activeVideo, {
          maxWidth: options?.maxWidth ?? 640,
          quality: options?.quality ?? 0.72,
          mirror: false,
        });
        if (snap?.dataUrl) {
          imageDataUrl = snap.dataUrl;
          this.lastCapturedFrame = {
            dataUrl: snap.dataUrl,
            capturedAtMs: now,
            width: snap.width,
            height: snap.height,
          };
          this.lastValidContextAtMs = now;
        }
      }
    }

    const visualContextAgeMs =
      this.lastValidContextAtMs !== null ? Math.max(0, now - this.lastValidContextAtMs) : null;

    return {
      cameraState,
      hasActiveStream,
      activeDetectors,
      localContext,
      visualContextAgeMs,
      imageDataUrl,
      reusedFrame,
    };
  }

  answerLocalQuestion(question: string): string | null {
    const animalReply = this.animalService.answerQuestion(question);
    if (animalReply) return animalReply;
    return answerLocalObjectQuestion(question, this.snapshot.objects);
  }

  async enrollActiveFace(label: string, consentConfirmed: boolean): Promise<{ ok: boolean; error?: string; label?: string }> {
    if (!this.lastFaceLandmarks || this.lastFaceLandmarks.length === 0) {
      return { ok: false, error: 'No live face detected. Enable Face Detection and look at the camera first.' };
    }
    const res = await faceRecognitionService.enrollFace({
      label,
      landmarks: this.lastFaceLandmarks,
      consentConfirmed,
    });
    if (!res.ok) return { ok: false, error: res.error };
    this.emit();
    return { ok: true, label: res.profile.label };
  }

  async analyzeCurrentFrameWithCloud(prompt: string): Promise<VisionAnalysisResponse | null> {
    const activeVideo = this.getActiveVideoElement();
    if (!activeVideo || this.cameraManager.getStatus() !== 'active') {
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
      const snap = this.frameCapture.exportSnapshotDataUrl(activeVideo, {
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

      const videoEl = this.getActiveVideoElement();
      if (
        this.isVideoFrameReady(videoEl) &&
        now - this.lastProcessTimeMs >= targetIntervalMs
      ) {
        this.lastProcessTimeMs = now;
        await this.processFrame(videoEl, now);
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

  private isVideoFrameReady(video: HTMLVideoElement | null): video is HTMLVideoElement {
    return Boolean(
      this.loopRunning &&
        this.cameraManager.getStatus() === 'active' &&
        video &&
        (this.attachedVideo === video || this.headlessVideo === video) &&
        video.isConnected &&
        video.readyState >= 2 &&
        !video.paused &&
        !video.ended &&
        Number.isFinite(video.videoWidth) &&
        Number.isFinite(video.videoHeight) &&
        video.videoWidth >= 2 &&
        video.videoHeight >= 2,
    );
  }

  private async processFrame(video: HTMLVideoElement, nowMs: number): Promise<void> {
    if (!this.isVideoFrameReady(video)) return;

    const startMs = performance.now();
    const modules = this.settings.modules;
    const mirror = this.settings.camera.mirror;

    const sampleWidth =
      this.settings.processingQuality === 'eco'
        ? 240
        : this.settings.processingQuality === 'high'
          ? 400
          : 320;
    const imgData = this.frameCapture.captureImageData(video, sampleWidth, mirror);
    if (!imgData || imgData.width < 2 || imgData.height < 2) return;

    const mpMaxWidth =
      this.settings.processingQuality === 'eco'
        ? 384
        : this.settings.processingQuality === 'high'
          ? 640
          : 480;
    const mpFrame = this.frameCapture.captureFrameCanvas(video, mpMaxWidth);
    if (!mpFrame || mpFrame.width < 2 || mpFrame.height < 2) return;

    const ts = Math.max(this.lastMediaPipeTs + 1, Math.floor(nowMs));
    this.lastMediaPipeTs = ts;
    this.frameCounter++;

    let objects = this.snapshot.objects;
    let disappearedObjects = this.snapshot.disappearedObjects;
    let animals: DetectedAnimal[] = this.snapshot.animals;
    let hands = this.snapshot.hands;
    let latestGesture = this.snapshot.latestGesture;
    let faces = this.snapshot.faces;
    let recognizedFaces: RecognizedFaceMatch[] = this.snapshot.recognizedFaces;
    let poses = this.snapshot.poses;
    let codes = this.snapshot.codes;
    let colorShape = this.snapshot.colorShape;
    let changeScore = this.snapshot.changeScore;

    const frameEvents: VisualChangeEvent[] = [];

    // 1) Lightweight pixel scene-change delta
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

    // 2) Object detection + persistent temporary-ID tracking (every frame or every 2nd in eco)
    const objStride = this.settings.processingQuality === 'eco' ? 3 : this.settings.processingQuality === 'high' ? 1 : 2;
    if (modules.objectDetection && this.frameCounter % objStride === 0) {
      try {
        this.loadingModules.add('objectDetection');
        const detector = await mediaPipeLoader.getObjectDetector(this.settings.confidenceThreshold);
        this.loadingModules.delete('objectDetection');
        delete this.moduleErrors.objectDetection;
        if (!this.isVideoFrameReady(video)) return;
        const result = detector.detectForVideo(mpFrame.canvas, ts);
        const vw = Math.max(1, mpFrame.width);
        const vh = Math.max(1, mpFrame.height);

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

        if (modules.animalRecognition) {
          animals = this.animalService.process(objects, Math.max(0.32, this.settings.confidenceThreshold - 0.05)).animals;
        } else {
          animals = [];
        }
      } catch (err) {
        this.loadingModules.delete('objectDetection');
        this.moduleErrors.objectDetection =
          err instanceof Error ? err.message : 'Object detection failed to load.';
      }
    }

    // 3) Hand tracking & 16-gesture classifier
    if (modules.handTracking) {
      try {
        this.loadingModules.add('handTracking');
        const landmarker = await mediaPipeLoader.getHandLandmarker();
        this.loadingModules.delete('handTracking');
        delete this.moduleErrors.handTracking;
        if (!this.isVideoFrameReady(video)) return;
        const result = landmarker.detectForVideo(mpFrame.canvas, ts);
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
        );
        hands = processed.hands;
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

    // 4) Face detection & uncertain expression estimates (opt-in OFF by default)
    if (modules.faceDetection && this.frameCounter % 2 === 0) {
      try {
        this.loadingModules.add('faceDetection');
        const faceModel = await mediaPipeLoader.getFaceLandmarker();
        this.loadingModules.delete('faceDetection');
        delete this.moduleErrors.faceDetection;
        if (!this.isVideoFrameReady(video)) return;
        const result = faceModel.detectForVideo(mpFrame.canvas, ts);
        faces = this.faceService.process(result, modules.facialExpression);
        const firstLm = result.faceLandmarks?.[0];
        this.lastFaceLandmarks = firstLm ? firstLm.map((p) => ({ x: p.x, y: p.y, z: p.z })) : null;
        if (modules.faceRecognition && result.faceLandmarks && result.faceLandmarks.length > 0) {
          await faceRecognitionService.ensureLoaded();
          recognizedFaces = result.faceLandmarks.map((lm, idx) =>
            faceRecognitionService.matchFace(
              faces[idx]?.id ?? `face-${idx + 1}`,
              lm.map((p) => ({ x: p.x, y: p.y, z: p.z })),
            ),
          );
        } else {
          recognizedFaces = [];
        }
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
        if (!this.isVideoFrameReady(video)) return;
        const result = poseModel.detectForVideo(mpFrame.canvas, ts);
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
      this.framesInWindow = 0;
      this.lastFpsWindowStart = nowMs;
    }

    this.snapshot = {
      timestampMs: nowMs,
      objects,
      disappearedObjects,
      animals,
      hands,
      latestGesture,
      faces,
      recognizedFaces,
      poses,
      codes,
      colorShape,
      scene,
      changeScore: Number(changeScore.toFixed(3)),
      recentChanges: this.recentChanges,
      telemetry: {
        fps,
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
