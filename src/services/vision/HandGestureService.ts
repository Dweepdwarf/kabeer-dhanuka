import type {
  BoundingBox,
  GestureEvent,
  HandGestureName,
  NormalizedPoint,
  SpatialManipulationState,
  TrackedHand,
} from '../../types/vision';

export const SUPPORTED_24_GESTURES: readonly HandGestureName[] = [
  'Open palm',
  'Closed fist',
  'Thumbs up',
  'Thumbs down',
  'Pointing',
  'Peace sign',
  'Three-finger gesture',
  'Four-finger gesture',
  'Pinch',
  'Raised index finger',
  'Raised little finger',
  'OK sign',
  'Stop gesture',
  'Hand waving',
  'Two-finger scroll',
  'Palm cursor',
  'Finger tap',
  'Thumb shortcut',
  'Swipe left',
  'Swipe right',
  'Two-hand open palms',
  'Two-hand spread',
  'Two-hand pinch',
  'Two-hand close fists',
] as const;

export interface HandGestureOptions {
  sensitivity?: number;
  cooldownMs?: number;
  confidenceMin?: number;
  disabledGestures?: HandGestureName[];
}

export const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

interface HandHistoryEntry {
  centerX: number;
  centerY: number;
  xs: number[];
  timestampMs: number;
  lastGesture: HandGestureName;
  gestureStartMs: number;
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

function classifySingleHandGesture(
  lm: NormalizedPoint[],
  waveDetected: boolean,
): { gesture: HandGestureName; confidence: number; pinchDistance: number } {
  const palmSize = Math.max(0.05, dist(lm[0], lm[9]));
  const pinchDistance = Math.min(1, dist(lm[4], lm[8]) / palmSize);

  const thumb = isThumbExtended(lm);
  const index = isFingerExtended(lm, 8, 6, 5);
  const middle = isFingerExtended(lm, 12, 10, 9);
  const ring = isFingerExtended(lm, 16, 14, 13);
  const pinky = isFingerExtended(lm, 20, 18, 17);
  const extendedCount = [index, middle, ring, pinky].filter(Boolean).length;

  // Pinch / OK sign check (ignore tight closed fists where thumb naturally touches curled index)
  const tipToThumb = dist(lm[4], lm[8]) / palmSize;
  const indexAwayFromPalm = dist(lm[8], lm[0]) > dist(lm[5], lm[0]) * 1.05;
  if (tipToThumb < 0.34 && (middle || ring || pinky || indexAwayFromPalm)) {
    if (middle && ring && pinky) {
      return { gesture: 'OK sign', confidence: 0.86, pinchDistance };
    }
    return { gesture: 'Pinch', confidence: 0.88, pinchDistance };
  }

  // Open palm / waving / stop gesture
  if (extendedCount === 4 && thumb) {
    if (waveDetected) return { gesture: 'Hand waving', confidence: 0.82, pinchDistance };
    const upright = lm[12].y < lm[0].y - palmSize * 0.65;
    if (upright && Math.abs(lm[5].x - lm[17].x) > palmSize * 0.45) {
      return { gesture: 'Stop gesture', confidence: 0.72, pinchDistance };
    }
    return { gesture: 'Open palm', confidence: 0.9, pinchDistance };
  }

  if (extendedCount === 4 && !thumb) {
    return { gesture: 'Four-finger gesture', confidence: 0.82, pinchDistance };
  }

  if (index && middle && ring && !pinky) {
    return { gesture: 'Three-finger gesture', confidence: 0.82, pinchDistance };
  }

  if (index && middle && !ring && !pinky) {
    return { gesture: 'Peace sign', confidence: 0.88, pinchDistance };
  }

  if (index && !middle && !ring && !pinky) {
    const upward = lm[8].y < lm[5].y - palmSize * 0.35;
    if (upward) {
      return { gesture: 'Raised index finger', confidence: 0.8, pinchDistance };
    }
    return { gesture: 'Pointing', confidence: 0.84, pinchDistance };
  }

  if (!index && !middle && !ring && pinky) {
    return { gesture: 'Raised little finger', confidence: 0.8, pinchDistance };
  }

  if (extendedCount === 0 && thumb) {
    const thumbUp = lm[4].y < lm[2].y - palmSize * 0.25 && lm[4].y < lm[5].y;
    const thumbDown = lm[4].y > lm[2].y + palmSize * 0.25 && lm[4].y > lm[5].y;
    if (thumbUp) return { gesture: 'Thumbs up', confidence: 0.86, pinchDistance };
    if (thumbDown) return { gesture: 'Thumbs down', confidence: 0.84, pinchDistance };
  }

  if (extendedCount === 0 && !thumb) {
    return { gesture: 'Closed fist', confidence: 0.87, pinchDistance };
  }

  return { gesture: 'None', confidence: 0, pinchDistance };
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

export class HandGestureService {
  private history = new Map<string, HandHistoryEntry>();
  private lastStableGesture: HandGestureName = 'None';
  private lastTwoHandDist: number | null = null;
  private lastTwoHandAngleDeg: number | null = null;
  private lastGestureEmitMs = 0;
  private wasPinching = false;
  private lastPinchStartMs = 0;

  reset(): void {
    this.history.clear();
    this.lastStableGesture = 'None';
    this.lastTwoHandDist = null;
    this.lastTwoHandAngleDeg = null;
    this.lastGestureEmitMs = 0;
    this.wasPinching = false;
    this.lastPinchStartMs = 0;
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
    options?: HandGestureOptions,
  ): {
    hands: TrackedHand[];
    gestureEvent: GestureEvent | null;
    entered: boolean;
    exited: boolean;
    spatialManipulation: SpatialManipulationState;
  } {
    const seenKeys = new Set<string>();
    const prevCount = this.history.size;
    const hands: TrackedHand[] = [];
    let gestureEvent: GestureEvent | null = null;
    const cooldownMs = options?.cooldownMs ?? 220;
    const confidenceMin = options?.confidenceMin ?? 0.5;
    const sensitivity = options?.sensitivity ?? 1.0;
    const disabledSet = new Set<HandGestureName>(options?.disabledGestures ?? []);

    rawHands.forEach((raw, idx) => {
      if (raw.landmarks.length < 21) return;
      const lm = mirror
        ? raw.landmarks.map((p) => ({ ...p, x: 1 - p.x }))
        : raw.landmarks;
      const key = `${raw.handedness}-${idx}`;
      seenKeys.add(key);

      const center = {
        x: (lm[0].x + lm[5].x + lm[9].x + lm[17].x) / 4,
        y: (lm[0].y + lm[5].y + lm[9].y + lm[17].y) / 4,
      };
      const prev = this.history.get(key);
      const dx = prev ? center.x - prev.centerX : 0;
      const dy = prev ? center.y - prev.centerY : 0;
      const xs = prev ? [...prev.xs.slice(-9), center.x] : [center.x];

      // Oscillation check for waving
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
        ? classifySingleHandGesture(lm, waveDetected)
        : { gesture: 'None' as HandGestureName, confidence: 0, pinchDistance: dist(lm[4], lm[8]) };

      const sameGesture = prev && prev.lastGesture === classified.gesture;
      const gestureStartMs = sameGesture ? prev.gestureStartMs : timestampMs;
      const gestureDurationMs = timestampMs - gestureStartMs;

      this.history.set(key, {
        centerX: center.x,
        centerY: center.y,
        xs,
        timestampMs,
        lastGesture: classified.gesture,
        gestureStartMs,
      });

      const { orientation, rotationDeg } = estimatePalmOrientation(lm, raw.handedness);
      hands.push({
        index: idx,
        handedness: raw.handedness,
        confidence: raw.confidence,
        landmarks: lm,
        bbox: computeBBox(lm),
        center,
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

    const canEmit = (name: HandGestureName, conf: number) =>
      name !== 'None' &&
      conf >= confidenceMin &&
      !disabledSet.has(name) &&
      timestampMs - this.lastGestureEmitMs >= cooldownMs;

    let swipeDirection: 'left' | 'right' | null = null;
    let twoHandScaleDelta = 1;
    let twoHandRotationDeltaDeg = 0;
    let pinchReleased = false;
    let isDoublePinch = false;

    const primary = hands[0];
    const isPinchingNow = Boolean(primary && (primary.gesture === 'Pinch' || primary.gesture === 'OK sign'));
    if (this.wasPinching && !isPinchingNow) {
      pinchReleased = true;
    } else if (!this.wasPinching && isPinchingNow) {
      if (this.lastPinchStartMs > 0 && timestampMs - this.lastPinchStartMs <= 420) {
        isDoublePinch = true;
      }
      this.lastPinchStartMs = timestampMs;
    }
    this.wasPinching = isPinchingNow;

    // Two-hand gestures & manipulation
    if (detectGestures && hands.length === 2) {
      const bothOpen =
        (hands[0].gesture === 'Open palm' || hands[0].gesture === 'Stop gesture') &&
        (hands[1].gesture === 'Open palm' || hands[1].gesture === 'Stop gesture');
      const d = Math.hypot(
        hands[0].center.x - hands[1].center.x,
        hands[0].center.y - hands[1].center.y,
      );
      const angleDeg =
        (Math.atan2(
          hands[1].center.y - hands[0].center.y,
          hands[1].center.x - hands[0].center.x,
        ) *
          180) /
        Math.PI;

      if (this.lastTwoHandDist !== null && this.lastTwoHandDist > 0.02) {
        twoHandScaleDelta = Number((d / this.lastTwoHandDist).toFixed(3));
      }
      if (this.lastTwoHandAngleDeg !== null) {
        let delta = angleDeg - this.lastTwoHandAngleDeg;
        if (delta > 180) delta -= 360;
        if (delta < -180) delta += 360;
        twoHandRotationDeltaDeg = Number(delta.toFixed(2));
      }

      if (bothOpen) {
        const spreading = this.lastTwoHandDist !== null && d - this.lastTwoHandDist > 0.04;
        const gestureName: HandGestureName = spreading ? 'Two-hand spread' : 'Two-hand open palms';
        if (gestureName !== this.lastStableGesture && canEmit(gestureName, 0.84)) {
          gestureEvent = {
            id: `gest-${timestampMs}`,
            gesture: gestureName,
            previousGesture: this.lastStableGesture,
            handedness: 'Both',
            confidence: 0.84,
            durationMs: Math.min(hands[0].gestureDurationMs, hands[1].gestureDurationMs),
            timestampIso: new Date().toISOString(),
          };
          this.lastStableGesture = gestureName;
          this.lastGestureEmitMs = timestampMs;
        }
      }
      this.lastTwoHandDist = d;
      this.lastTwoHandAngleDeg = angleDeg;
    } else {
      this.lastTwoHandDist = null;
      this.lastTwoHandAngleDeg = null;
      if (detectGestures && primary) {
        // Directional swipe check across recent x history
        const histKey = `${primary.handedness}-0`;
        const hEntry = this.history.get(histKey);
        const swipeThreshold = 0.24 / Math.max(0.5, sensitivity);
        if (hEntry && hEntry.xs.length >= 4) {
          const spanX = hEntry.xs[hEntry.xs.length - 1] - hEntry.xs[0];
          if (Math.abs(spanX) >= swipeThreshold) {
            swipeDirection = spanX > 0 ? 'right' : 'left';
            const swipeName: HandGestureName = swipeDirection === 'right' ? 'Swipe right' : 'Swipe left';
            if (canEmit(swipeName, Math.min(primary.confidence, 0.9))) {
              gestureEvent = {
                id: `gest-${timestampMs}`,
                gesture: swipeName,
                previousGesture: this.lastStableGesture,
                handedness: primary.handedness,
                confidence: Math.min(primary.confidence, 0.9),
                durationMs: primary.gestureDurationMs,
                timestampIso: new Date().toISOString(),
              };
              this.lastStableGesture = swipeName;
              this.lastGestureEmitMs = timestampMs;
            }
          }
        }

        if (
          !gestureEvent &&
          primary.gesture !== 'None' &&
          primary.gestureDurationMs >= 260 &&
          primary.gesture !== this.lastStableGesture &&
          canEmit(primary.gesture, Math.min(primary.gestureConfidence, primary.confidence))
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
          this.lastGestureEmitMs = timestampMs;
        } else if (primary.gesture === 'None') {
          this.lastStableGesture = 'None';
        }
      } else if (!primary || primary.gesture === 'None') {
        this.lastStableGesture = 'None';
      }
    }

    const spatialManipulation: SpatialManipulationState = {
      handCount: hands.length,
      activeHandedness:
        hands.length === 2 ? 'Both' : primary ? primary.handedness : 'Unknown',
      confidence: primary ? primary.confidence : 0,
      isOpenPalm: Boolean(primary && primary.gesture === 'Open palm'),
      isPinching: isPinchingNow,
      isClosedFist: Boolean(primary && primary.gesture === 'Closed fist'),
      isPointing: Boolean(primary && primary.gesture === 'Pointing'),
      isTwoFingerScroll: Boolean(primary && primary.gesture === 'Two-finger scroll'),
      isPalmCursor: Boolean(primary && primary.gesture === 'Palm cursor'),
      isThumbShortcut: Boolean(primary && primary.gesture === 'Thumb shortcut'),
      fingerTapTriggered: Boolean(primary && primary.gesture === 'Finger tap'),
      twoHandPinchActive:
        hands.length === 2 &&
        (hands[0].gesture === 'Pinch' || hands[0].gesture === 'OK sign') &&
        (hands[1].gesture === 'Pinch' || hands[1].gesture === 'OK sign'),
      twoHandOpenPalmsActive:
        hands.length === 2 &&
        hands[0].gesture === 'Open palm' &&
        hands[1].gesture === 'Open palm',
      twoHandClosedFistsActive:
        hands.length === 2 &&
        hands[0].gesture === 'Closed fist' &&
        hands[1].gesture === 'Closed fist',
      scrollDeltaY: primary ? primary.velocity.dy : 0,
      depthScaleDelta: 1,
      palmCursor: primary ? primary.center : null,
      swipeDirection,
      dragDeltaX: primary ? primary.velocity.dx : 0,
      dragDeltaY: primary ? primary.velocity.dy : 0,
      rotationDeltaDeg: primary ? primary.palmRotationDeg : 0,
      twoHandScaleDelta,
      twoHandRotationDeltaDeg,
      pointer: primary?.landmarks[8] ? { x: primary.landmarks[8].x, y: primary.landmarks[8].y } : null,
      activeGesture: gestureEvent?.gesture ?? primary?.gesture ?? 'None',
      locked: false,
      pinchReleased,
      isDoublePinch,
      timestampMs,
    };

    return {
      hands,
      gestureEvent,
      entered: prevCount === 0 && this.history.size > 0,
      exited: prevCount > 0 && this.history.size === 0,
      spatialManipulation,
    };
  }
}
