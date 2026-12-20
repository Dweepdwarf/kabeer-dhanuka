export type CameraStatus =
  | 'idle'
  | 'requesting'
  | 'active'
  | 'paused'
  | 'error'
  | 'disconnected';

export type ResolutionPreset = 'auto' | '360p' | '480p' | '720p' | '1080p' | 'max';

export type VisionModuleKey =
  | 'objectDetection'
  | 'objectTracking'
  | 'handTracking'
  | 'gestureRecognition'
  | 'faceDetection'
  | 'facialExpression'
  | 'poseTracking'
  | 'sceneUnderstanding'
  | 'ocr'
  | 'qrBarcode'
  | 'colorShape'
  | 'changeDetection';

export type ProcessingQuality = 'eco' | 'balanced' | 'high';

export interface CameraDeviceInfo {
  deviceId: string;
  label: string;
  kind: 'integrated' | 'usb' | 'virtual' | 'unknown';
  groupId: string;
}

export interface CameraTrackRange {
  min: number;
  max: number;
  step: number;
}

export interface CameraHardwareCapabilities {
  width?: CameraTrackRange;
  height?: CameraTrackRange;
  frameRate?: CameraTrackRange;
  brightness?: CameraTrackRange;
  contrast?: CameraTrackRange;
  saturation?: CameraTrackRange;
  exposureCompensation?: CameraTrackRange;
  focusModes?: string[];
  exposureModes?: string[];
}

export interface CameraControlValues {
  primaryDeviceId: string;
  secondaryDeviceId: string;
  resolution: ResolutionPreset;
  frameRate: number;
  mirror: boolean;
  previewVisible: boolean;
  brightness: number | null;
  contrast: number | null;
  saturation: number | null;
  focusMode: 'continuous' | 'single-shot' | 'manual' | 'auto';
  exposureMode: 'continuous' | 'manual' | 'auto';
}

export interface BoundingBox {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width: number; // normalized 0..1
  height: number; // normalized 0..1
}

export interface NormalizedPoint {
  x: number; // 0..1
  y: number; // 0..1
  z?: number;
  visibility?: number;
}

export type ObjectMovementState = 'new' | 'moving' | 'stationary' | 'disappeared';

export interface DetectedObject {
  id: string; // raw per-frame index
  trackId?: string; // temporary session track ID
  label: string;
  confidence: number;
  bbox: BoundingBox;
  positionLabel: string; // e.g. 'center', 'top-left'
  relativeSize: number; // 0..1 fraction of frame area
  movementState?: ObjectMovementState;
  movementDirection?: string; // e.g. 'left', 'right', 'up', 'down', 'still'
  velocity?: { dx: number; dy: number };
  lastSeenMs?: number;
  framesSeen?: number;
}

export type HandGestureName =
  | 'None'
  | 'Open palm'
  | 'Closed fist'
  | 'Pointing'
  | 'Raised index finger'
  | 'Thumbs up'
  | 'Thumbs down'
  | 'Pinch'
  | 'Release pinch'
  | 'Double pinch'
  | 'Point and pinch'
  | 'Peace sign'
  | 'Three-finger gesture'
  | 'Four-finger gesture'
  | 'OK sign'
  | 'Stop gesture'
  | 'Hand waving'
  | 'Swipe left'
  | 'Swipe right'
  | 'Swipe up'
  | 'Swipe down'
  | 'Two-finger swipe left'
  | 'Two-finger swipe right'
  | 'Two-hand open palms'
  | 'Two-hand spread'
  | 'Two-hand close'
  | 'Two-hand pinch scale'
  | 'Two-hand rotation'
  | 'Hand rotation'
  | 'Hand raise'
  | 'Circular hand movement'
  | 'Raised little finger';

export interface SpatialManipulationState {
  handCount: number;
  pointerX: number; // smoothed normalized 0..1 (index tip or palm center)
  pointerY: number;
  palmCenterX: number;
  palmCenterY: number;
  isPinching: boolean;
  isDoublePinch: boolean;
  pinchReleased: boolean;
  isDrawingPose: boolean; // raised index / pointing
  isOpenPalm: boolean;
  isClosedFist: boolean;
  isTwoFinger: boolean;
  twoHandDistance: number | null;
  twoHandScaleDelta: number; // multiplier around 1.0
  twoHandRotationDeltaDeg: number; // angle delta between two wrists/palms
  rotationDeltaDeg: number;
  dragDeltaX: number;
  dragDeltaY: number;
  handedness: 'Left' | 'Right' | 'Both' | 'Unknown';
}

export interface TrackedHand {
  index: number;
  handedness: 'Left' | 'Right' | 'Unknown';
  confidence: number;
  landmarks: NormalizedPoint[]; // 21 landmarks
  bbox: BoundingBox;
  center: { x: number; y: number };
  indexTip?: { x: number; y: number };
  thumbTip?: { x: number; y: number };
  isPinching?: boolean;
  palmOrientation: 'facing-camera' | 'away' | 'sideways' | 'unknown';
  palmRotationDeg: number;
  pinchDistance: number; // normalized 0..1
  velocity: { dx: number; dy: number };
  gesture: HandGestureName;
  gestureConfidence: number;
  gestureDurationMs: number;
  entered?: boolean;
}

export interface GestureEvent {
  id: string;
  gesture: HandGestureName;
  previousGesture: HandGestureName;
  handedness: 'Left' | 'Right' | 'Both' | 'Unknown';
  confidence: number;
  durationMs: number;
  swipeDirection?: 'left' | 'right' | 'up' | 'down';
  scaleDelta?: number;
  rotationDeltaDeg?: number;
  timestampIso: string;
}

export interface ExpressionEstimate {
  label: 'Happiness' | 'Sadness' | 'Anger' | 'Surprise' | 'Fear' | 'Disgust' | 'Neutral';
  score: number; // 0..1 uncertain visual cue
}

export interface TrackedFace {
  id: string;
  bbox: BoundingBox;
  confidence: number;
  partiallyObscured: boolean;
  headYawDeg: number; // -45..45 estimate
  headPitchDeg: number; // -35..35 estimate
  headRollDeg: number; // -45..45 estimate
  headDirection: string; // e.g. 'facing forward', 'turned left'
  gazeEstimate: string | null; // null if low confidence
  expressionEstimates: ExpressionEstimate[];
  topExpression: ExpressionEstimate | null;
  landmarksCount: number;
  movement?: string;
}

export interface TrackedPose {
  id: string;
  landmarks: NormalizedPoint[]; // 33 landmarks
  bodyOrientation: 'front' | 'left' | 'right' | 'back' | 'uncertain';
  activityEstimate: string; // e.g. 'Sitting', 'Standing', 'Raising arm', 'Bending'
  activityConfidence: 'low' | 'medium';
  keyPointsPresent: number;
  isMoving: boolean;
}

export interface ColorSwatch {
  name: string;
  hex: string;
  rgb: { r: number; g: number; b: number };
  percentage: number;
}

export interface ShapeObservation {
  shape: 'circle' | 'rectangle' | 'square' | 'triangle' | 'line';
  confidence: number;
  bbox: BoundingBox;
  areaRatio: number;
}

export interface ColorShapeResult {
  dominantColors: ColorSwatch[];
  brightnessLevel: 'dark' | 'dim' | 'balanced' | 'bright';
  contrastLevel: 'low' | 'medium' | 'high';
  textureHint: 'smooth' | 'textured' | 'cluttered';
  shapes: ShapeObservation[];
  analyzedAtIso: string;
}

export interface DecodedCode {
  id: string;
  format: string;
  rawValue: string;
  bbox: BoundingBox | null;
  isUrl: boolean;
  safeUrl: string | null;
  securityWarnings: string[];
  detectedAtIso: string;
}

export interface OcrResult {
  text: string;
  confidence: number;
  language: string;
  paragraphs: string[];
  headings: string[];
  possibleTables: string[][];
  wordCount: number;
  elapsedMs: number;
  analyzedAtIso: string;
}

export interface SpatialRelation {
  subject: string;
  relation: 'on top of' | 'beside' | 'near' | 'in front of' | 'behind';
  object: string;
}

export interface SceneSummary {
  environmentHint: string; // e.g. 'workspace / desk area', 'indoor room', 'outdoor / bright scene'
  confidenceNote: string;
  description: string;
  foregroundObjects: string[];
  backgroundObjects: string[];
  relations: SpatialRelation[];
  lighting: string;
  analyzedAtIso: string;
}

export interface VisualChangeEvent {
  id: string;
  kind: 'object_entered' | 'object_left' | 'object_moved' | 'scene_shift' | 'hand_entered' | 'hand_left';
  summary: string;
  severity: number; // 0..1
  timestampIso: string;
}

export interface VisualMemoryEntry {
  id: string;
  timestampIso: string;
  summary: string;
  objects: string[];
  sceneHint: string;
  ocrSnippet?: string;
  source: 'local' | 'cloud-vqa';
  userPinned?: boolean;
}

export interface VisionModuleSettings {
  objectDetection: boolean;
  objectTracking: boolean;
  handTracking: boolean;
  gestureRecognition: boolean;
  faceDetection: boolean;
  facialExpression: boolean;
  poseTracking: boolean;
  sceneUnderstanding: boolean;
  ocr: boolean;
  qrBarcode: boolean;
  colorShape: boolean;
  changeDetection: boolean;
}

export interface VisionSettings {
  camera: CameraControlValues;
  modules: VisionModuleSettings;
  processingQuality: ProcessingQuality;
  sampleRateHz: number; // 1..15 local sampling rate
  confidenceThreshold: number; // 0.25..0.85
  trackingStability: number; // 0.2..0.95
  ocrLanguage: string; // 'eng', 'hin', 'eng+hin'
  periodicCloudAnalysis: boolean;
  periodicCloudIntervalSec: number; // 5..60
  sphereReactionsEnabled: boolean;
  gestureActionsEnabled: boolean;
  gestureSensitivity: number; // 0.5..1.5
  gestureCooldownMs: number; // 200..1500
  gestureConfidenceMin: number; // 0.5..0.95
  gestureCalibrationScale: number; // 0.7..1.4 hand-size calibration multiplier
  disabledGestures: HandGestureName[];
  airDrawingEnabled: boolean;
  hologramControlsEnabled: boolean;
  youtubeGesturesEnabled: boolean;
  globalGestureControlEnabled: boolean;
  performanceMode: 'auto' | 'balanced' | 'performance';
}

export interface VisionRuntimeTelemetry {
  fps: number;
  handFps: number;
  avgLuminance: number; // 0..255
  lightingWarning: string | null;
  wasmSource: 'local' | 'cdn' | 'none';
  lastFrameProcessMs: number;
  delegateUsed: 'GPU' | 'CPU' | 'N/A';
  resolutionActual: string;
  activeModules: VisionModuleKey[];
  loadingModules: VisionModuleKey[];
  moduleErrors: Partial<Record<VisionModuleKey, string>>;
  framesProcessed: number;
  cloudAnalysisActive: boolean;
  lastCloudAnalysisAtIso: string | null;
}

export interface VisionFrameSnapshot {
  timestampMs: number;
  objects: DetectedObject[];
  disappearedObjects: DetectedObject[];
  hands: TrackedHand[];
  latestGesture: GestureEvent | null;
  spatialManipulation: SpatialManipulationState | null;
  faces: TrackedFace[];
  poses: TrackedPose[];
  codes: DecodedCode[];
  colorShape: ColorShapeResult | null;
  scene: SceneSummary | null;
  changeScore: number; // 0..1 pixel delta
  recentChanges: VisualChangeEvent[];
  telemetry: VisionRuntimeTelemetry;
}

export interface VisionAnalysisResponse {
  ok: boolean;
  text: string;
  model: string;
  usedFallback?: boolean;
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number } | null;
  timestampIso: string;
}

export interface VisionSphereSignal {
  cameraActive: boolean;
  handCount: number;
  handCenter: { x: number; y: number } | null; // normalized 0..1
  gesturePulse: number; // 0..1 decaying pulse on gesture detection
  lastGesture: HandGestureName;
  analyzing: boolean;
}

export const DEFAULT_VISION_SETTINGS: VisionSettings = {
  camera: {
    primaryDeviceId: '',
    secondaryDeviceId: '',
    resolution: '720p',
    frameRate: 24,
    mirror: true,
    previewVisible: true,
    brightness: null,
    contrast: null,
    saturation: null,
    focusMode: 'auto',
    exposureMode: 'auto',
  },
  modules: {
    objectDetection: true,
    objectTracking: true,
    handTracking: true,
    gestureRecognition: true,
    faceDetection: false,
    facialExpression: false,
    poseTracking: false,
    sceneUnderstanding: true,
    ocr: true,
    qrBarcode: true,
    colorShape: true,
    changeDetection: true,
  },
  processingQuality: 'balanced',
  sampleRateHz: 6,
  confidenceThreshold: 0.42,
  trackingStability: 0.65,
  ocrLanguage: 'eng',
  periodicCloudAnalysis: false,
  periodicCloudIntervalSec: 15,
  sphereReactionsEnabled: true,
  gestureActionsEnabled: false,
  gestureSensitivity: 1.0,
  gestureCooldownMs: 420,
  gestureConfidenceMin: 0.7,
  gestureCalibrationScale: 1.0,
  disabledGestures: [],
  airDrawingEnabled: false,
  hologramControlsEnabled: true,
  youtubeGesturesEnabled: false,
  globalGestureControlEnabled: false,
  performanceMode: 'auto',
};
