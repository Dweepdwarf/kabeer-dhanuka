import type { FaceLandmarkerResult, PoseLandmarkerResult } from '@mediapipe/tasks-vision';
import type {
  BoundingBox,
  ExpressionEstimate,
  NormalizedPoint,
  TrackedFace,
  TrackedPose,
} from '../../types/vision.ts';

/**
 * Standard 33-point MediaPipe Pose skeleton connections for canvas rendering.
 */
export const POSE_CONNECTIONS: Array<[number, number]> = [
  [11, 12], // shoulders
  [11, 13], [13, 15], // left arm
  [12, 14], [14, 16], // right arm
  [11, 23], [12, 24], // torso
  [23, 24], // hips
  [23, 25], [25, 27], // left leg
  [24, 26], [26, 28], // right leg
  [27, 29], [29, 31],
  [28, 30], [30, 32],
  [0, 1], [1, 2], [2, 3], [3, 7],
  [0, 4], [4, 5], [5, 6], [6, 8],
  [9, 10],
];

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeBoundingBox(landmarks: NormalizedPoint[]): BoundingBox {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const pt of landmarks) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  const padX = (maxX - minX) * 0.08;
  const padY = (maxY - minY) * 0.08;
  const x = clamp01(minX - padX);
  const y = clamp01(minY - padY);
  return {
    x,
    y,
    width: clamp01(maxX + padX - x),
    height: clamp01(maxY + padY - y),
  };
}

function extractHeadPose(
  landmarks: NormalizedPoint[],
  matrixData?: Float32Array | number[],
): { yaw: number; pitch: number; roll: number } {
  // Prefer transformation matrix from MediaPipe FaceLandmarker when available (row/col-major 4x4)
  if (matrixData && matrixData.length >= 16) {
    const r00 = matrixData[0];
    const r10 = matrixData[1];
    const r20 = matrixData[2];
    const r21 = matrixData[6];
    const r22 = matrixData[10];
    const sy = Math.sqrt(r00 * r00 + r10 * r10);
    if (sy > 1e-4) {
      const pitch = Math.atan2(r21, r22) * (180 / Math.PI);
      const yaw = Math.atan2(-r20, sy) * (180 / Math.PI);
      const roll = Math.atan2(r10, r00) * (180 / Math.PI);
      return {
        yaw: Math.round(clamp(yaw, -65, 65)),
        pitch: Math.round(clamp(pitch, -50, 50)),
        roll: Math.round(clamp(roll, -60, 60)),
      };
    }
  }

  // Geometric fallback using nose tip (1), eyes (33, 263), chin (152), forehead (10)
  const nose = landmarks[1];
  const leftEye = landmarks[33];
  const rightEye = landmarks[263];
  const forehead = landmarks[10];
  const chin = landmarks[152];
  if (!nose || !leftEye || !rightEye || !forehead || !chin) {
    return { yaw: 0, pitch: 0, roll: 0 };
  }
  const eyeCenterX = (leftEye.x + rightEye.x) / 2;
  const eyeCenterY = (leftEye.y + rightEye.y) / 2;
  const eyeSpan = Math.max(0.02, Math.abs(rightEye.x - leftEye.x));
  const faceHeight = Math.max(0.04, Math.abs(chin.y - forehead.y));

  const yaw = clamp(((nose.x - eyeCenterX) / eyeSpan) * 70, -65, 65);
  const pitch = clamp(((nose.y - eyeCenterY) / faceHeight - 0.34) * 90, -50, 50);
  const roll = clamp(
    Math.atan2(rightEye.y - leftEye.y, rightEye.x - leftEye.x) * (180 / Math.PI),
    -60,
    60,
  );
  return {
    yaw: Math.round(yaw),
    pitch: Math.round(pitch),
    roll: Math.round(roll),
  };
}

function classifyHeadDirection(yaw: number, pitch: number): string {
  const parts: string[] = [];
  if (yaw > 16) parts.push('turned right');
  else if (yaw < -16) parts.push('turned left');
  if (pitch > 15) parts.push('tilted down');
  else if (pitch < -15) parts.push('tilted up');
  return parts.length > 0 ? parts.join(', ') : 'facing forward';
}

function estimateExpressionsFromBlendshapes(
  blendshapes?: Array<{ categoryName: string; score: number }>,
): ExpressionEstimate[] {
  if (!blendshapes || blendshapes.length === 0) return [];
  const scoreMap = new Map<string, number>();
  for (const cat of blendshapes) {
    scoreMap.set(cat.categoryName, clamp01(cat.score));
  }
  const get = (name: string) => scoreMap.get(name) ?? 0;

  // Map 52 ARKit-style facial blendshape cues into cautious visual expression estimates.
  // These are visual muscle-movement estimates only, never emotional diagnoses.
  const happy = clamp01((get('mouthSmileLeft') + get('mouthSmileRight')) * 0.65);
  const sad = clamp01(
    (get('mouthFrownLeft') + get('mouthFrownRight')) * 0.55 + get('browInnerUp') * 0.25,
  );
  const anger = clamp01(
    (get('browDownLeft') + get('browDownRight')) * 0.55 +
      (get('mouthPressLeft') + get('mouthPressRight')) * 0.2,
  );
  const surprise = clamp01(
    (get('eyeWideLeft') + get('eyeWideRight')) * 0.35 +
      get('jawOpen') * 0.4 +
      get('browInnerUp') * 0.25,
  );
  const fear = clamp01(
    (get('eyeWideLeft') + get('eyeWideRight')) * 0.32 +
      (get('mouthStretchLeft') + get('mouthStretchRight')) * 0.32 +
      get('browInnerUp') * 0.25,
  );
  const disgust = clamp01(
    (get('noseSneerLeft') + get('noseSneerRight')) * 0.55 + get('mouthUpperUpLeft') * 0.25,
  );
  const maxActive = Math.max(happy, sad, anger, surprise, fear, disgust);
  const neutral = clamp01(1 - maxActive * 1.1);

  const list: ExpressionEstimate[] = [
    { label: 'Neutral', score: Number(neutral.toFixed(2)) },
    { label: 'Happiness', score: Number(happy.toFixed(2)) },
    { label: 'Sadness', score: Number(sad.toFixed(2)) },
    { label: 'Anger', score: Number(anger.toFixed(2)) },
    { label: 'Surprise', score: Number(surprise.toFixed(2)) },
    { label: 'Fear', score: Number(fear.toFixed(2)) },
    { label: 'Disgust', score: Number(disgust.toFixed(2)) },
  ];

  return list.sort((a, b) => b.score - a.score);
}

function estimateGaze(
  blendshapes?: Array<{ categoryName: string; score: number }>,
): string | null {
  if (!blendshapes || blendshapes.length === 0) return null;
  const s = new Map<string, number>();
  for (const b of blendshapes) s.set(b.categoryName, b.score);
  const lookLeft = ((s.get('eyeLookOutLeft') ?? 0) + (s.get('eyeLookInRight') ?? 0)) / 2;
  const lookRight = ((s.get('eyeLookInLeft') ?? 0) + (s.get('eyeLookOutRight') ?? 0)) / 2;
  const lookUp = ((s.get('eyeLookUpLeft') ?? 0) + (s.get('eyeLookUpRight') ?? 0)) / 2;
  const lookDown = ((s.get('eyeLookDownLeft') ?? 0) + (s.get('eyeLookDownRight') ?? 0)) / 2;

  const threshold = 0.36;
  const best = Math.max(lookLeft, lookRight, lookUp, lookDown);
  if (best < threshold) return 'roughly toward camera';
  if (lookLeft === best) return 'looking left (approx.)';
  if (lookRight === best) return 'looking right (approx.)';
  if (lookUp === best) return 'looking up (approx.)';
  if (lookDown === best) return 'looking down (approx.)';
  return null;
}

export class FaceTrackingService {
  private prevCenters = new Map<number, { x: number; y: number }>();

  process(result: FaceLandmarkerResult, includeExpressions: boolean): TrackedFace[] {
    const faces: TrackedFace[] = [];
    const nextCenters = new Map<number, { x: number; y: number }>();

    const allLandmarks = result.faceLandmarks ?? [];
    for (let i = 0; i < allLandmarks.length; i++) {
      const lm = allLandmarks[i];
      if (!lm || lm.length < 10) continue;

      const bbox = computeBoundingBox(lm);
      const center = { x: bbox.x + bbox.width / 2, y: bbox.y + bbox.height / 2 };
      const prev = this.prevCenters.get(i);
      nextCenters.set(i, center);

      let movement = 'steady';
      if (prev) {
        const dist = Math.hypot(center.x - prev.x, center.y - prev.y);
        if (dist > 0.03) movement = 'moving';
      }

      // Rough partial-occlusion cue: face cropped near frame edge or unusually narrow aspect
      const edgeClipped =
        bbox.x < 0.015 ||
        bbox.y < 0.015 ||
        bbox.x + bbox.width > 0.985 ||
        bbox.y + bbox.height > 0.985;
      const weirdAspect = bbox.width / Math.max(0.01, bbox.height) < 0.42;

      const matrix = result.facialTransformationMatrixes?.[i]?.data;
      const { yaw, pitch, roll } = extractHeadPose(lm, matrix);
      const blendshapes = result.faceBlendshapes?.[i]?.categories;
      const expressions = includeExpressions ? estimateExpressionsFromBlendshapes(blendshapes) : [];
      const topExpression = expressions.length > 0 && expressions[0].score >= 0.28 ? expressions[0] : null;

      faces.push({
        id: `face-${i + 1}`,
        bbox,
        confidence: edgeClipped ? 0.6 : 0.85,
        partiallyObscured: edgeClipped || weirdAspect,
        headYawDeg: yaw,
        headPitchDeg: pitch,
        headRollDeg: roll,
        headDirection: classifyHeadDirection(yaw, pitch),
        gazeEstimate: includeExpressions ? estimateGaze(blendshapes) : null,
        expressionEstimates: expressions,
        topExpression,
        landmarksCount: lm.length,
        movement,
      });
    }

    this.prevCenters = nextCenters;
    return faces;
  }

  reset(): void {
    this.prevCenters.clear();
  }
}

export class PoseTrackingService {
  private prevTorso: { x: number; y: number; shoulderWidth: number; wristY: number } | null = null;

  process(result: PoseLandmarkerResult): TrackedPose[] {
    const allPoses = result.landmarks ?? [];
    const output: TrackedPose[] = [];

    for (let i = 0; i < allPoses.length; i++) {
      const lm = allPoses[i];
      if (!lm || lm.length < 25) continue;

      const visible = lm.filter((p) => (p.visibility ?? 0.6) > 0.45);
      const lShoulder = lm[11];
      const rShoulder = lm[12];
      const lHip = lm[23];
      const rHip = lm[24];
      const lWrist = lm[15];
      const rWrist = lm[16];
      const lKnee = lm[25];
      const rKnee = lm[26];
      const nose = lm[0];

      const shoulderWidth = Math.hypot(lShoulder.x - rShoulder.x, lShoulder.y - rShoulder.y);
      const torsoX = (lShoulder.x + rShoulder.x) / 2;
      const torsoY = (lShoulder.y + rShoulder.y) / 2;
      const avgHipY = (lHip.y + rHip.y) / 2;
      const torsoHeight = Math.max(0.05, avgHipY - torsoY);

      let bodyOrientation: TrackedPose['bodyOrientation'] = 'uncertain';
      if ((lShoulder.visibility ?? 0) > 0.4 && (rShoulder.visibility ?? 0) > 0.4) {
        const zDiff = (lShoulder.z ?? 0) - (rShoulder.z ?? 0);
        if (Math.abs(zDiff) > 0.16) {
          bodyOrientation = zDiff > 0 ? 'right' : 'left';
        } else if (nose && (nose.visibility ?? 0) > 0.4) {
          bodyOrientation = 'front';
        } else {
          bodyOrientation = 'back';
        }
      }

      const raisingLeft = (lWrist.visibility ?? 0) > 0.45 && lWrist.y < lShoulder.y - 0.05;
      const raisingRight = (rWrist.visibility ?? 0) > 0.45 && rWrist.y < rShoulder.y - 0.05;
      const hipVisible = (lHip.visibility ?? 0) > 0.45 && (rHip.visibility ?? 0) > 0.45;
      const kneeVisible = (lKnee.visibility ?? 0) > 0.4 && (rKnee.visibility ?? 0) > 0.4;

      let activityEstimate = 'Posture detected';
      let activityConfidence: 'low' | 'medium' = 'low';

      const avgWristY = (lWrist.y + rWrist.y) / 2;
      const moved = this.prevTorso
        ? Math.hypot(torsoX - this.prevTorso.x, torsoY - this.prevTorso.y) > 0.025
        : false;
      const wristDelta = this.prevTorso ? Math.abs(avgWristY - this.prevTorso.wristY) : 0;

      if (raisingLeft || raisingRight) {
        activityEstimate = wristDelta > 0.03 ? 'Waving / arm moving' : 'Raising arm';
        activityConfidence = 'medium';
      } else if (hipVisible && Math.abs(torsoX - (lHip.x + rHip.x) / 2) > torsoHeight * 0.36) {
        activityEstimate = 'Bending / leaning';
        activityConfidence = 'low';
      } else if (kneeVisible && hipVisible) {
        const legSpanY = Math.abs((lKnee.y + rKnee.y) / 2 - avgHipY);
        if (legSpanY < torsoHeight * 0.55) {
          activityEstimate = 'Sitting (approx.)';
          activityConfidence = 'low';
        } else {
          activityEstimate = 'Standing (approx.)';
          activityConfidence = 'low';
        }
      } else if (moved) {
        activityEstimate = 'Moving / adjusting posture';
        activityConfidence = 'low';
      } else if (bodyOrientation === 'left' || bodyOrientation === 'right') {
        activityEstimate = `Turned ${bodyOrientation}`;
        activityConfidence = 'low';
      }

      this.prevTorso = { x: torsoX, y: torsoY, shoulderWidth, wristY: avgWristY };

      output.push({
        id: `pose-${i + 1}`,
        landmarks: lm.map((p) => ({ x: p.x, y: p.y, z: p.z, visibility: p.visibility })),
        bodyOrientation,
        activityEstimate,
        activityConfidence,
        keyPointsPresent: visible.length,
        isMoving: moved || wristDelta > 0.035,
      });
    }

    return output;
  }

  reset(): void {
    this.prevTorso = null;
  }
}
