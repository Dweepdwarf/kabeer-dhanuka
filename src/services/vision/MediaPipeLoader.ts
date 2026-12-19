import {
  FaceLandmarker,
  FilesetResolver,
  HandLandmarker,
  ObjectDetector,
  PoseLandmarker,
} from '@mediapipe/tasks-vision';

// Pinned official MediaPipe Tasks Vision WASM and model bundles hosted on Google Cloud / jsDelivr
const MEDIAPIPE_WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22-rc.20250304/wasm';
const HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const OBJECT_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const POSE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

type VisionFileset = Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;

/**
 * Lazy singleton loader for MediaPipe Vision models with GPU -> CPU delegate fallback.
 * Prevents duplicate model instances and frees GPU/WASM memory on shutdown.
 */
class MediaPipeLoaderImpl {
  private filesetPromise: Promise<VisionFileset> | null = null;
  private handLandmarker: HandLandmarker | null = null;
  private handPromise: Promise<HandLandmarker> | null = null;
  private objectDetector: ObjectDetector | null = null;
  private objectPromise: Promise<ObjectDetector> | null = null;
  private faceLandmarker: FaceLandmarker | null = null;
  private facePromise: Promise<FaceLandmarker> | null = null;
  private poseLandmarker: PoseLandmarker | null = null;
  private posePromise: Promise<PoseLandmarker> | null = null;
  private delegateUsed: 'GPU' | 'CPU' | 'N/A' = 'N/A';

  getDelegateUsed(): 'GPU' | 'CPU' | 'N/A' {
    return this.delegateUsed;
  }

  private async getFileset(): Promise<VisionFileset> {
    if (!this.filesetPromise) {
      this.filesetPromise = FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL).catch((err) => {
        this.filesetPromise = null;
        throw err;
      });
    }
    return this.filesetPromise;
  }

  private async tryWithDelegate<T>(
    factory: (delegate: 'GPU' | 'CPU') => Promise<T>,
  ): Promise<T> {
    try {
      const instance = await factory('GPU');
      this.delegateUsed = 'GPU';
      return instance;
    } catch {
      const instance = await factory('CPU');
      this.delegateUsed = 'CPU';
      return instance;
    }
  }

  async getHandLandmarker(): Promise<HandLandmarker> {
    if (this.handLandmarker) return this.handLandmarker;
    if (!this.handPromise) {
      this.handPromise = (async () => {
        const fileset = await this.getFileset();
        const model = await this.tryWithDelegate((delegate) =>
          HandLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate },
            runningMode: 'VIDEO',
            numHands: 2,
            minHandDetectionConfidence: 0.5,
            minHandPresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          }),
        );
        this.handLandmarker = model;
        return model;
      })().catch((err) => {
        this.handPromise = null;
        throw err;
      });
    }
    return this.handPromise;
  }

  async getObjectDetector(scoreThreshold = 0.42): Promise<ObjectDetector> {
    if (this.objectDetector) {
      this.objectDetector.setOptions({ scoreThreshold });
      return this.objectDetector;
    }
    if (!this.objectPromise) {
      this.objectPromise = (async () => {
        const fileset = await this.getFileset();
        const model = await this.tryWithDelegate((delegate) =>
          ObjectDetector.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: OBJECT_MODEL_URL, delegate },
            runningMode: 'VIDEO',
            scoreThreshold,
            maxResults: 16,
          }),
        );
        this.objectDetector = model;
        return model;
      })().catch((err) => {
        this.objectPromise = null;
        throw err;
      });
    }
    return this.objectPromise;
  }

  async getFaceLandmarker(): Promise<FaceLandmarker> {
    if (this.faceLandmarker) return this.faceLandmarker;
    if (!this.facePromise) {
      this.facePromise = (async () => {
        const fileset = await this.getFileset();
        const model = await this.tryWithDelegate((delegate) =>
          FaceLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate },
            runningMode: 'VIDEO',
            numFaces: 4,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
            minFaceDetectionConfidence: 0.5,
            minFacePresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          }),
        );
        this.faceLandmarker = model;
        return model;
      })().catch((err) => {
        this.facePromise = null;
        throw err;
      });
    }
    return this.facePromise;
  }

  async getPoseLandmarker(): Promise<PoseLandmarker> {
    if (this.poseLandmarker) return this.poseLandmarker;
    if (!this.posePromise) {
      this.posePromise = (async () => {
        const fileset = await this.getFileset();
        const model = await this.tryWithDelegate((delegate) =>
          PoseLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: POSE_MODEL_URL, delegate },
            runningMode: 'VIDEO',
            numPoses: 1,
            minPoseDetectionConfidence: 0.5,
            minPosePresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          }),
        );
        this.poseLandmarker = model;
        return model;
      })().catch((err) => {
        this.posePromise = null;
        throw err;
      });
    }
    return this.posePromise;
  }

  disposeAll(): void {
    try { this.handLandmarker?.close(); } catch { /* ignore */ }
    try { this.objectDetector?.close(); } catch { /* ignore */ }
    try { this.faceLandmarker?.close(); } catch { /* ignore */ }
    try { this.poseLandmarker?.close(); } catch { /* ignore */ }
    this.handLandmarker = null;
    this.handPromise = null;
    this.objectDetector = null;
    this.objectPromise = null;
    this.faceLandmarker = null;
    this.facePromise = null;
    this.poseLandmarker = null;
    this.posePromise = null;
    this.delegateUsed = 'N/A';
  }
}

export const mediaPipeLoader = new MediaPipeLoaderImpl();
