import type {
  BoundingBox,
  GestureEvent,
  HandGestureName,
  NormalizedPoint,
  SpatialManipulationState,
  TrackedHand,
} from '../../types/vision';

export const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

/** Canonical list of the 24 interactive gestures supported for calibration and testing. */
export const SUPPORTED_24_GESTURES: readonly HandGestureName[] = [
  'Open palm',
  'Closed fist',
  'Pointing',
  'Raised index finger',
  'Thumbs up',
  'Thumbs down',
  'Pinch',
  'Release pinch',
  'Double pinch',
  'Point and pinch',
  'Peace sign',
  'Three-finger gesture',
  'Four-finger gesture',
  'OK sign',
  'Stop gesture',
  'Hand waving',
  'Swipe left',
  'Swipe right',
  'Swipe up',
  'Swipe down',
  'Two-finger swipe left',
  'Two-finger swipe right',
  'Two-hand spread',
  'Two-hand close',
] as const;

export interface HandProcessOptions {
  sensitivity?: number; // 0.5..1.5 (default 1.0)
  cooldownMs?: number; // 200..1500 (default 420)
  confidenceMin?: number; // 0.5..0.95 (default 0.7)
  calibrationScale?: number; // 0.7..1.4 (default 1.0)
  disabledGestures?: HandGestureName[];
}

interface HandHistoryEntry {
  centerX: number;
  centerY: number;
  pointerX: number;
  pointerY: number;
  rotationDeg: number;
  xs: number[];
  ys: number[];
  timestamps: number[];
  timestampMs: number;
  lastGesture: HandGestureName;
  gestureStartMs: number;
  wasPinching: boolean;
  lastPinchReleaseMs: number;
  lastPinchStartMs: number;
}

function dist(a: NormalizedPoint, b: NormalizedPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function isFingerExtended(
  lm: NormalizedPoint[],
  tipIdx: number,
  pipIdx: number,
  mcpIdx: number,
  wristIdx = 0,
): boolean {
  const tipDist = dist(lm[tipIdx], lm[wristIdx]);
  const pipDist = dist(lm[pipIdx], lm[wristIdx]);
  const mcpDist = dist(lm[mcpIdx], lm[wristIdx]);
  return tipDist > pipDist * 1.07 && tipDist > mcpDist * 1.18;
}

function isThumbExtended(lm: NormalizedPoint[]): boolean {
  const palmCenter = { x: (lm[0].x + lm[5].x + lm[17].x) / 3, y: (lm[0].y + lm[5].y + lm[17].y) / 3 };
  return dist(lm[4], palmCenter) > dist(lm[2], palmCenter) * 1.25 && dist(lm[4], lm[5]) > dist(lm[3], lm[5]) * 1.08;
}

function normalizeAngleDelta(deg: number): number {
  let d = deg;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

function classifySingleHandGesture(
  lm: NormalizedPoint[],
  waveDetected: boolean,
  sensitivity: number,
  calibrationScale: number,
): { gesture: HandGestureName; confidence: number; pinchDistance: number; isPinching: boolean } {
  const palmSize = Math.max(0.05, dist(lm[0], lm[9]) * calibrationScale);
  const pinchDistance = Math.min(1, dist(lm[4], lm[8]) / palmSize);
  const middlePinchDist = Math.min(1, dist(lm[4], lm[12]) / palmSize);

  const thumb = isThumbExtended(lm);
  const index = isFingerExtended(lm, 8, 6, 5);
  const middle = isFingerExtended(lm, 12, 10, 9);
  const ring = isFingerExtended(lm, 16, 14, 13);
  const pinky = isFingerExtended(lm, 20, 18, 17);
  const extendedCount = [index, middle, ring, pinky].filter(Boolean).length;

  const pinchThreshold = Math.min(0.48, Math.max(0.24, 0.34 * (0.85 + sensitivity * 0.15)));
  const indexAwayFromPalm = dist(lm[8], lm[0]) > dist(lm[5], lm[0]) * 1.05;
  const isThumbIndexPinch = pinchDistance < pinchThreshold && (middle || ring || pinky || indexAwayFromPalm);
  const isPointAndPinch =
    index && !ring && !pinky && !isThumbIndexPinch && middlePinchDist < pinchThreshold * 1.08;

  if (isPointAndPinch) {
    return { gesture: 'Point and pinch', confidence: 0.83, pinchDistance: middlePinchDist, isPinching: true };
  }

  if (isThumbIndexPinch) {
    if (middle && ring && pinky) {
      return { gesture: 'OK sign', confidence: 0.86, pinchDistance, isPinching: true };
    }
    return { gesture: 'Pinch', confidence: 0.89, pinchDistance, isPinching: true };
  }

  if (extendedCount === 4 && thumb) {
    if (waveDetected) return { gesture: 'Hand waving', confidence: 0.84, pinchDistance, isPinching: false };
    const upright = lm[12].y < lm[0].y - palmSize * 0.65;
    if (upright && Math.abs(lm[5].x - lm[17].x) > palmSize * 0.45) {
      return { gesture: 'Stop gesture', confidence: 0.78, pinchDistance, isPinching: false };
    }
    return { gesture: 'Open palm', confidence: 0.9, pinchDistance, isPinching: false };
  }

  if (extendedCount === 4 && !thumb) {
    return { gesture: 'Four-finger gesture', confidence: 0.83, pinchDistance, isPinching: false };
  }

  if (index && middle && ring && !pinky) {
    return { gesture: 'Three-finger gesture', confidence: 0.83, pinchDistance, isPinching: false };
  }

  if (index && middle && !ring && !pinky) {
    return { gesture: 'Peace sign', confidence: 0.88, pinchDistance, isPinching: false };
  }

  if (index && !middle && !ring && !pinky) {
    const upward = lm[8].y < lm[5].y - palmSize * 0.35;
    if (upward) {
      return { gesture: 'Raised index finger', confidence: 0.85, pinchDistance, isPinching: false };
    }
    return { gesture: 'Pointing', confidence: 0.84, pinchDistance, isPinching: false };
  }

  if (!index && !middle && !ring && pinky) {
    return { gesture: 'Raised little finger', confidence: 0.81, pinchDistance, isPinching: false };
  }

  if (extendedCount === 0 && thumb) {
    const thumbUp = lm[4].y < lm[2].y - palmSize * 0.25 && lm[4].y < lm[5].y;
    const thumbDown = lm[4].y > lm[2].y + palmSize * 0.25 && lm[4].y > lm[5].y;
    if (thumbUp) return { gesture: 'Thumbs up', confidence: 0.87, pinchDistance, isPinching: false };
    if (thumbDown) return { gesture: 'Thumbs down', confidence: 0.85, pinchDistance, isPinching: false };
  }

  if (extendedCount === 0 && !thumb) {
    return { gesture: 'Closed fist', confidence: 0.88, pinchDistance, isPinching: false };
  }

  return { gesture: 'None', confidence: 0, pinchDistance, isPinching: false };
}

function computeBBox(lm: NormalizedPoint[]): BoundingBox {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const p of lm) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return {
    x: Math.max(0, minX),
    y: Math.max(0, minY),
    width: Math.max(0.01, Math.min(1, maxX - minX)),
    height: Math.max(0.01, Math.min(1, maxY - minY)),
  };
}

function estimatePalmOrientation(
  lm: NormalizedPoint[],
  handedness: 'Left' | 'Right' | 'Unknown',
): { orientation: TrackedHand['palmOrientation']; rotationDeg: number } {
  const vx1 = lm[5].x - lm[0].x;
  const vy1 = lm[5].y - lm[0].y;
  const vx2 = lm[17].x - lm[0].x;
  const vy2 = lm[17].y - lm[0].y;
  const crossZ = vx1 * vy2 - vy1 * vx2;
  const rotationDeg = Math.round((Math.atan2(lm[9].y - lm[0].y, lm[9].x - lm[0].x) * 180) / Math.PI + 90);
  if (Math.abs(crossZ) < 0.002) {
    return { orientation: 'sideways', rotationDeg };
  }
  const facing = handedness === 'Left' ? crossZ > 0 : crossZ < 0;
  return { orientation: facing ? 'facing-camera' : 'away', rotationDeg };
}

function detectSwipe(
  xs: number[],
  ys: number[],
  timestamps: number[],
  sensitivity: number,
): 'left' | 'right' | 'up' | 'down' | null {
  if (xs.length < 3 || timestamps.length < 3) return null;
  const windowIdx = Math.max(0, xs.length - 5);
  const dtSec = (timestamps[timestamps.length - 1] - timestamps[windowIdx]) / 1000;
  if (dtSec < 0.08 || dtSec > 0.78) return null;

  const dx = xs[xs.length - 1] - xs[windowIdx];
  const dy = ys[ys.length - 1] - ys[windowIdx];
  const minDisplacement = 0.16 / Math.max(0.55, Math.min(1.5, sensitivity));
  const minSpeed = 0.4 / Math.max(0.55, Math.min(1.5, sensitivity));

  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX > absY * 1.45 && absX >= minDisplacement && absX / dtSec >= minSpeed) {
    return dx > 0 ? 'right' : 'left';
  }
  if (absY > absX * 1.45 && absY >= minDisplacement && absY / dtSec >= minSpeed) {
    return dy > 0 ? 'down' : 'up';
  }
  return null;
}

function detectCircularMotion(xs: number[], ys: number[]): boolean {
  if (xs.length < 8 || ys.length < 8) return false;
  const cx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const cy = ys.reduce((a, b) => a + b, 0) / ys.length;
  let totalAngle = 0;
  let minR = Infinity;
  let maxR = 0;
  for (let i = 1; i < xs.length; i++) {
    const r = Math.hypot(xs[i] - cx, ys[i] - cy);
    minR = Math.min(minR, r);
    maxR = Math.max(maxR, r);
    const a1 = Math.atan2(ys[i - 1] - cy, xs[i - 1] - cx);
    const a2 = Math.atan2(ys[i] - cy, xs[i] - cx);
    totalAngle += normalizeAngleDelta(((a2 - a1) * 180) / Math.PI);
  }
  return minR > 0.035 && maxR < 0.28 && Math.abs(totalAngle) > 220;
}

export class HandGestureService {
  private history = new Map<string, HandHistoryEntry>();
  private lastStableGesture: HandGestureName = 'None';
  private lastTwoHandDist: number | null = null;
  private lastTwoHandAngleDeg: number | null = null;
  private lastEmitMs = 0;
  private lastSwipeEmitMs = 0;

  reset(): void {
    this.history.clear();
    this.lastStableGesture = 'None';
    this.lastTwoHandDist = null;
    this.lastTwoHandAngleDeg = null;
    this.lastEmitMs = 0;
    this.lastSwipeEmitMs = 0;
  }

  processHands(
    rawHands: Array<{
      landmarks: NormalizedPoint[];
      handedness: 'Left' | 'Right' | 'Unknown';
      confidence: number;
    }>,
    timestampMs: number,
    mirror: boolean,
    detectGestures: boolean,
    options?: HandProcessOptions,
  ): {
    hands: TrackedHand[];
    gestureEvent: GestureEvent | null;
    spatialManipulation: SpatialManipulationState | null;
    entered: boolean;
    exited: boolean;
  } {
    const sensitivity = Math.max(0.5, Math.min(1.5, options?.sensitivity ?? 1.0));
    const cooldownMs = Math.max(200, Math.min(1500, options?.cooldownMs ?? 420));
    const confidenceMin = Math.max(0.5, Math.min(0.95, options?.confidenceMin ?? 0.7));
    const calibrationScale = Math.max(0.7, Math.min(1.4, options?.calibrationScale ?? 1.0));
    const disabledSet = new Set<HandGestureName>(options?.disabledGestures ?? []);

    const isAllowed = (name: HandGestureName, conf: number) =>
      name !== 'None' && conf >= confidenceMin && !disabledSet.has(name);

    const seenKeys = new Set<string>();
    const prevCount = this.history.size;
    const hands: TrackedHand[] = [];
    let gestureEvent: GestureEvent | null = null;
    let primaryRotationDelta = 0;
    let primaryDragDx = 0;
    let primaryDragDy = 0;
    let pinchReleased = false;
    let isDoublePinch = false;

    rawHands.forEach((raw, idx) => {
      if (raw.landmarks.length < 21) return;
      const lm = mirror
        ? raw.landmarks.map((p) => ({ ...p, x: 1 - p.x }))
        : raw.landmarks;
      const key = `${raw.handedness}-${idx}`;
      seenKeys.add(key);

      const rawCenter = {
        x: (lm[0].x + lm[5].x + lm[9].x + lm[17].x) / 4,
        y: (lm[0].y + lm[5].y + lm[9].y + lm[17].y) / 4,
      };
      const rawPointer = { x: lm[8].x, y: lm[8].y };
      const prev = this.history.get(key);

      const smoothAlpha = 0.55;
      const center = prev
        ? {
            x: prev.centerX + (rawCenter.x - prev.centerX) * smoothAlpha,
            y: prev.centerY + (rawCenter.y - prev.centerY) * smoothAlpha,
          }
        : rawCenter;
      const pointer = prev
        ? {
            x: prev.pointerX + (rawPointer.x - prev.pointerX) * 0.65,
            y: prev.pointerY + (rawPointer.y - prev.pointerY) * 0.65,
          }
        : rawPointer;

      const dx = prev ? center.x - prev.centerX : 0;
      const dy = prev ? center.y - prev.centerY : 0;
      const xs = prev ? [...prev.xs.slice(-11), center.x] : [center.x];
      const ys = prev ? [...prev.ys.slice(-11), center.y] : [center.y];
      const timestamps = prev ? [...prev.timestamps.slice(-11), timestampMs] : [timestampMs];

      let waveDetected = false;
      if (xs.length >= 6) {
        let signChanges = 0;
        let prevSign = 0;
        for (let i = 1; i < xs.length; i++) {
          const step = xs[i] - xs[i - 1];
          if (Math.abs(step) > 0.015) {
            const sign = step > 0 ? 1 : -1;
            if (prevSign && sign !== prevSign) signChanges++;
            prevSign = sign;
          }
        }
        waveDetected = signChanges >= 2;
      }

      const classified = detectGestures
        ? classifySingleHandGesture(lm, waveDetected, sensitivity, calibrationScale)
        : { gesture: 'None' as HandGestureName, confidence: 0, pinchDistance: dist(lm[4], lm[8]), isPinching: false };

      const wasPinching = prev?.wasPinching ?? false;
      let lastPinchReleaseMs = prev?.lastPinchReleaseMs ?? 0;
      let lastPinchStartMs = prev?.lastPinchStartMs ?? 0;
      if (idx === 0) {
        if (wasPinching && !classified.isPinching) {
          pinchReleased = true;
          lastPinchReleaseMs = timestampMs;
        }
        if (!wasPinching && classified.isPinching) {
          if (lastPinchStartMs > 0 && timestampMs - lastPinchStartMs >= 160 && timestampMs - lastPinchStartMs <= 680) {
            isDoublePinch = true;
          }
          lastPinchStartMs = timestampMs;
        }
      }

      const sameGesture = prev && prev.lastGesture === classified.gesture;
      const gestureStartMs = sameGesture ? prev.gestureStartMs : timestampMs;
      const gestureDurationMs = timestampMs - gestureStartMs;

      const { orientation, rotationDeg } = estimatePalmOrientation(lm, raw.handedness);
      const rotDelta = prev ? normalizeAngleDelta(rotationDeg - prev.rotationDeg) : 0;

      if (idx === 0) {
        primaryRotationDelta = Math.abs(rotDelta) > 2.5 ? rotDelta : 0;
        primaryDragDx = dx;
        primaryDragDy = dy;
      }

      this.history.set(key, {
        centerX: center.x,
        centerY: center.y,
        pointerX: pointer.x,
        pointerY: pointer.y,
        rotationDeg,
        xs,
        ys,
        timestamps,
        timestampMs,
        lastGesture: classified.gesture,
        gestureStartMs,
        wasPinching: classified.isPinching,
        lastPinchReleaseMs,
        lastPinchStartMs,
      });

      hands.push({
        index: idx,
        handedness: raw.handedness,
        confidence: raw.confidence,
        landmarks: lm,
        bbox: computeBBox(lm),
        center,
        indexTip: pointer,
        thumbTip: { x: lm[4].x, y: lm[4].y },
        isPinching: classified.isPinching,
        palmOrientation: orientation,
        palmRotationDeg: rotationDeg,
        pinchDistance: Number(classified.pinchDistance.toFixed(3)),
        velocity: { dx: Number(dx.toFixed(4)), dy: Number(dy.toFixed(4)) },
        gesture: classified.gesture,
        gestureConfidence: classified.confidence,
        gestureDurationMs,
        entered: !prev,
      });
    });

    for (const k of Array.from(this.history.keys())) {
      if (!seenKeys.has(k)) this.history.delete(k);
    }

    let twoHandDistance: number | null = null;
    let twoHandScaleDelta = 1;
    let twoHandRotationDeltaDeg = 0;

    // Two-hand conflict-free arbitration (higher priority than single-hand events)
    if (detectGestures && hands.length === 2) {
      const d = Math.hypot(
        hands[0].center.x - hands[1].center.x,
        hands[0].center.y - hands[1].center.y,
      );
      const angleDeg = (Math.atan2(hands[1].center.y - hands[0].center.y, hands[1].center.x - hands[0].center.x) * 180) / Math.PI;
      twoHandDistance = d;
      if (this.lastTwoHandDist !== null && this.lastTwoHandDist > 0.04) {
        twoHandScaleDelta = Math.max(0.72, Math.min(1.38, d / this.lastTwoHandDist));
      }
      if (this.lastTwoHandAngleDeg !== null) {
        const ad = normalizeAngleDelta(angleDeg - this.lastTwoHandAngleDeg);
        twoHandRotationDeltaDeg = Math.abs(ad) > 1.8 ? Number(ad.toFixed(2)) : 0;
      }

      const bothOpen =
        (hands[0].gesture === 'Open palm' || hands[0].gesture === 'Stop gesture') &&
        (hands[1].gesture === 'Open palm' || hands[1].gesture === 'Stop gesture');
      const bothPinching = Boolean(hands[0].isPinching && hands[1].isPinching);

      if (bothPinching && Math.abs(twoHandScaleDelta - 1) > 0.03) {
        if (isAllowed('Two-hand pinch scale', 0.87) && timestampMs - this.lastEmitMs >= Math.min(cooldownMs, 260)) {
          gestureEvent = {
            id: `gest-${timestampMs}`,
            gesture: 'Two-hand pinch scale',
            previousGesture: this.lastStableGesture,
            handedness: 'Both',
            confidence: 0.87,
            durationMs: Math.min(hands[0].gestureDurationMs, hands[1].gestureDurationMs),
            scaleDelta: Number(twoHandScaleDelta.toFixed(3)),
            rotationDeltaDeg: twoHandRotationDeltaDeg,
            timestampIso: new Date().toISOString(),
          };
          this.lastStableGesture = 'Two-hand pinch scale';
          this.lastEmitMs = timestampMs;
        }
      } else if (Math.abs(twoHandRotationDeltaDeg) >= 8 / sensitivity && (bothOpen || bothPinching)) {
        if (isAllowed('Two-hand rotation', 0.84) && timestampMs - this.lastEmitMs >= Math.min(cooldownMs, 300)) {
          gestureEvent = {
            id: `gest-${timestampMs}`,
            gesture: 'Two-hand rotation',
            previousGesture: this.lastStableGesture,
            handedness: 'Both',
            confidence: 0.84,
            durationMs: Math.min(hands[0].gestureDurationMs, hands[1].gestureDurationMs),
            rotationDeltaDeg: Math.round(twoHandRotationDeltaDeg),
            timestampIso: new Date().toISOString(),
          };
          this.lastStableGesture = 'Two-hand rotation';
          this.lastEmitMs = timestampMs;
        }
      } else if (bothOpen && this.lastTwoHandDist !== null) {
        const diff = d - this.lastTwoHandDist;
        const spreadThresh = 0.04 / sensitivity;
        const gestureName: HandGestureName =
          diff > spreadThresh
            ? 'Two-hand spread'
            : diff < -spreadThresh
              ? 'Two-hand close'
              : 'Two-hand open palms';
        if (
          isAllowed(gestureName, 0.85) &&
          gestureName !== this.lastStableGesture &&
          timestampMs - this.lastEmitMs >= cooldownMs
        ) {
          gestureEvent = {
            id: `gest-${timestampMs}`,
            gesture: gestureName,
            previousGesture: this.lastStableGesture,
            handedness: 'Both',
            confidence: 0.85,
            durationMs: Math.min(hands[0].gestureDurationMs, hands[1].gestureDurationMs),
            scaleDelta: Number(twoHandScaleDelta.toFixed(3)),
            timestampIso: new Date().toISOString(),
          };
          this.lastStableGesture = gestureName;
          this.lastEmitMs = timestampMs;
        }
      }
      this.lastTwoHandDist = d;
      this.lastTwoHandAngleDeg = angleDeg;
    } else {
      this.lastTwoHandDist = null;
      this.lastTwoHandAngleDeg = null;
      const primary = hands[0];
      if (detectGestures && primary) {
        const primaryKey = `${primary.handedness}-${primary.index}`;
        const hist = this.history.get(primaryKey);

        // Priority 1: Double pinch (quick grab-select toggle)
        if (isDoublePinch && isAllowed('Double pinch', 0.86) && timestampMs - this.lastEmitMs >= Math.min(cooldownMs, 260)) {
          gestureEvent = {
            id: `gest-${timestampMs}`,
            gesture: 'Double pinch',
            previousGesture: this.lastStableGesture,
            handedness: primary.handedness,
            confidence: 0.86,
            durationMs: 120,
            timestampIso: new Date().toISOString(),
          };
          this.lastStableGesture = 'Double pinch';
          this.lastEmitMs = timestampMs;
        }

        // Priority 2: Pinch release (drop)
        if (
          !gestureEvent &&
          pinchReleased &&
          isAllowed('Release pinch', 0.84) &&
          timestampMs - this.lastEmitMs >= Math.min(cooldownMs, 220)
        ) {
          gestureEvent = {
            id: `gest-${timestampMs}`,
            gesture: 'Release pinch',
            previousGesture: this.lastStableGesture,
            handedness: primary.handedness,
            confidence: 0.84,
            durationMs: 80,
            timestampIso: new Date().toISOString(),
          };
          this.lastStableGesture = 'Release pinch';
          this.lastEmitMs = timestampMs;
        }

        // Priority 3: Directional swipe & two-finger swipe
        if (!gestureEvent && hist && timestampMs - this.lastSwipeEmitMs >= Math.max(cooldownMs, 480)) {
          const swipeDir = detectSwipe(hist.xs, hist.ys, hist.timestamps, sensitivity);
          if (swipeDir && primary.gesture !== 'Closed fist') {
            const isTwoFingerSwipe =
              primary.gesture === 'Peace sign' && (swipeDir === 'left' || swipeDir === 'right');
            const swipeGesture: HandGestureName = isTwoFingerSwipe
              ? swipeDir === 'left'
                ? 'Two-finger swipe left'
                : 'Two-finger swipe right'
              : swipeDir === 'left'
                ? 'Swipe left'
                : swipeDir === 'right'
                  ? 'Swipe right'
                  : swipeDir === 'up'
                    ? 'Swipe up'
                    : 'Swipe down';
            if (isAllowed(swipeGesture, 0.84)) {
              gestureEvent = {
                id: `gest-${timestampMs}`,
                gesture: swipeGesture,
                previousGesture: this.lastStableGesture,
                handedness: primary.handedness,
                confidence: 0.84,
                durationMs: 220,
                swipeDirection: swipeDir,
                timestampIso: new Date().toISOString(),
              };
              this.lastStableGesture = swipeGesture;
              this.lastEmitMs = timestampMs;
              this.lastSwipeEmitMs = timestampMs;
            }
          }
        }

        // Priority 4: Circular hand movement
        if (!gestureEvent && hist && detectCircularMotion(hist.xs, hist.ys) && isAllowed('Circular hand movement', 0.8) && timestampMs - this.lastEmitMs >= Math.max(cooldownMs, 650)) {
          gestureEvent = {
            id: `gest-${timestampMs}`,
            gesture: 'Circular hand movement',
            previousGesture: this.lastStableGesture,
            handedness: primary.handedness,
            confidence: 0.8,
            durationMs: 500,
            timestampIso: new Date().toISOString(),
          };
          this.lastStableGesture = 'Circular hand movement';
          this.lastEmitMs = timestampMs;
        }

        // Priority 5: Hand raise (hand positioned high in frame with upward velocity)
        if (
          !gestureEvent &&
          primary.center.y < 0.25 &&
          primary.velocity.dy < -0.02 / sensitivity &&
          isAllowed('Hand raise', 0.8) &&
          timestampMs - this.lastEmitMs >= Math.max(cooldownMs, 600)
        ) {
          gestureEvent = {
            id: `gest-${timestampMs}`,
            gesture: 'Hand raise',
            previousGesture: this.lastStableGesture,
            handedness: primary.handedness,
            confidence: 0.8,
            durationMs: primary.gestureDurationMs,
            timestampIso: new Date().toISOString(),
          };
          this.lastStableGesture = 'Hand raise';
          this.lastEmitMs = timestampMs;
        }

        // Priority 6: Intentional single-hand palm rotation
        if (
          !gestureEvent &&
          Math.abs(primaryRotationDelta) >= 18 / sensitivity &&
          (primary.gesture === 'Open palm' || primary.gesture === 'Pinch') &&
          isAllowed('Hand rotation', 0.78) &&
          timestampMs - this.lastEmitMs >= cooldownMs
        ) {
          gestureEvent = {
            id: `gest-${timestampMs}`,
            gesture: 'Hand rotation',
            previousGesture: this.lastStableGesture,
            handedness: primary.handedness,
            confidence: 0.78,
            durationMs: primary.gestureDurationMs,
            rotationDeltaDeg: Math.round(primaryRotationDelta),
            timestampIso: new Date().toISOString(),
          };
          this.lastStableGesture = 'Hand rotation';
          this.lastEmitMs = timestampMs;
        }

        // Priority 7: Stable static pose gesture
        const holdThresholdMs = Math.max(160, Math.round(250 / sensitivity));
        if (
          !gestureEvent &&
          isAllowed(primary.gesture, primary.gestureConfidence) &&
          primary.gestureDurationMs >= holdThresholdMs &&
          primary.gesture !== this.lastStableGesture &&
          timestampMs - this.lastEmitMs >= cooldownMs
        ) {
          gestureEvent = {
            id: `gest-${timestampMs}`,
            gesture: primary.gesture,
            previousGesture: this.lastStableGesture,
            handedness: primary.handedness,
            confidence: primary.gestureConfidence,
            durationMs: primary.gestureDurationMs,
            timestampIso: new Date().toISOString(),
          };
          this.lastStableGesture = primary.gesture;
          this.lastEmitMs = timestampMs;
        } else if (primary.gesture === 'None') {
          this.lastStableGesture = 'None';
        }
      } else {
        this.lastStableGesture = 'None';
      }
    }

    const primaryHand = hands[0];
    const spatialManipulation: SpatialManipulationState | null = primaryHand
      ? {
          handCount: hands.length,
          pointerX: primaryHand.indexTip?.x ?? primaryHand.center.x,
          pointerY: primaryHand.indexTip?.y ?? primaryHand.center.y,
          palmCenterX: primaryHand.center.x,
          palmCenterY: primaryHand.center.y,
          isPinching: Boolean(primaryHand.isPinching),
          isDoublePinch,
          pinchReleased,
          isDrawingPose:
            primaryHand.gesture === 'Raised index finger' || primaryHand.gesture === 'Pointing',
          isOpenPalm:
            primaryHand.gesture === 'Open palm' || primaryHand.gesture === 'Stop gesture',
          isClosedFist: primaryHand.gesture === 'Closed fist',
          isTwoFinger: primaryHand.gesture === 'Peace sign',
          twoHandDistance,
          twoHandScaleDelta,
          twoHandRotationDeltaDeg,
          rotationDeltaDeg: primaryRotationDelta,
          dragDeltaX: primaryDragDx,
          dragDeltaY: primaryDragDy,
          handedness: hands.length === 2 ? 'Both' : primaryHand.handedness,
        }
      : null;

    return {
      hands,
      gestureEvent,
      spatialManipulation,
      entered: prevCount === 0 && this.history.size > 0,
      exited: prevCount > 0 && this.history.size === 0,
    };
  }
}
