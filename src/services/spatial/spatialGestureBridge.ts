/**
 * Real MediaPipe Hand-Gesture Bridge for VISION Spatial Mode.
 *
 * Consumes ONLY real TrackedHand[] output produced by visionOrchestrator
 * (which enforces isVideoFrameReady & captureFrameCanvas guards).
 * Reuses the existing GestureStateMachine (One Euro smoothing, 300ms hold,
 * cooldown, and lock) with zero synthetic landmarks.
 */

import type { SpatialManipulationState, TrackedHand } from '../../types/vision';
import { GestureStateMachine, type Point3D } from '../phase6/gestureEngine';
import type { GestureCalibrationConfig } from './spatialStore';

function dist2(a: Point3D, b: Point3D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function isExtended(lm: Point3D[], tip: number, pip: number, mcp: number): boolean {
  const wrist = lm[0];
  return (
    dist2(lm[tip], wrist) > dist2(lm[pip], wrist) * 1.07 &&
    dist2(lm[tip], wrist) > dist2(lm[mcp], wrist) * 1.18
  );
}

function isThumbOut(lm: Point3D[]): boolean {
  const palm = {
    x: (lm[0].x + lm[5].x + lm[17].x) / 3,
    y: (lm[0].y + lm[5].y + lm[17].y) / 3,
    z: 0,
  };
  return dist2(lm[4], palm) > dist2(lm[2], palm) * 1.24;
}

export interface SpatialHandFrameResult {
  manipulation: SpatialManipulationState;
  rawPhase6Gesture: string;
  holdProgress: number;
}

export function suggestCalibrationFromHands(hands: TrackedHand[]): Partial<GestureCalibrationConfig> | null {
  if (hands.length === 0) return null;
  const h = hands[0];
  if (!h.landmarks || h.landmarks.length < 21) return null;
  const palmSize = Math.max(0.05, dist2(
    { x: h.landmarks[0].x, y: h.landmarks[0].y, z: h.landmarks[0].z ?? 0 },
    { x: h.landmarks[9].x, y: h.landmarks[9].y, z: h.landmarks[9].z ?? 0 },
  ));
  const rawPinch = dist2(
    { x: h.landmarks[4].x, y: h.landmarks[4].y, z: h.landmarks[4].z ?? 0 },
    { x: h.landmarks[8].x, y: h.landmarks[8].y, z: h.landmarks[8].z ?? 0 },
  );
  const ratio = rawPinch / palmSize;
  // Estimate comfortable pinch threshold slightly above closed pinch or mid-range of current open span
  const pinchThreshold = Math.min(0.5, Math.max(0.24, ratio < 0.45 ? ratio + 0.12 : 0.34));
  const neutralPalmSpan = Math.min(0.36, Math.max(0.09, palmSize));
  return {
    pinchThreshold: Number(pinchThreshold.toFixed(3)),
    neutralPalmSpan: Number(neutralPalmSpan.toFixed(3)),
    calibratedAtIso: new Date().toISOString(),
  };
}

export class SpatialGestureBridge {
  private machine: GestureStateMachine;
  private lastCenter: { x: number; y: number } | null = null;
  private lastPalmSize: number | null = null;
  private lastScrollY: number | null = null;
  private lastIndexY: number | null = null;
  private lastTapMs = -Infinity;
  private lastRotDeg: number | null = null;
  private lastTwoDist: number | null = null;
  private lastTwoAngleDeg: number | null = null;
  private xSwipeHistory: Array<{ x: number; t: number }> = [];
  private lastSwipeMs = -Infinity;
  private locked = false;
  private lockCooldownUntilMs = 0;

  constructor(holdMs = 300) {
    this.machine = new GestureStateMachine({ holdMs, cooldownMs: 650 });
  }

  setLocked(locked: boolean): void {
    this.locked = locked;
    this.machine.setLocked(locked);
  }

  reset(): void {
    this.machine.reset();
    this.lastCenter = null;
    this.lastPalmSize = null;
    this.lastScrollY = null;
    this.lastIndexY = null;
    this.lastTapMs = -Infinity;
    this.lastRotDeg = null;
    this.lastTwoDist = null;
    this.lastTwoAngleDeg = null;
    this.xSwipeHistory = [];
    this.lastSwipeMs = -Infinity;
    this.locked = false;
    this.lockCooldownUntilMs = 0;
  }

  process(
    hands: TrackedHand[],
    timestampMs: number,
    options?: {
      enabled?: boolean;
      sensitivity?: number;
      calibration?: Partial<GestureCalibrationConfig>;
    },
  ): SpatialHandFrameResult {
    const enabled = options?.enabled !== false;
    const sens = Math.max(0.4, Math.min(2.0, options?.sensitivity ?? 1.0));
    const preferred = options?.calibration?.preferredHand ?? 'both';
    const pinchThresh = options?.calibration?.pinchThreshold ?? 0.34;
    const swipeThresh = options?.calibration?.swipeThreshold ?? 0.34;

    const empty: SpatialManipulationState = {
      handCount: 0,
      activeHandedness: 'Unknown',
      confidence: 0,
      isOpenPalm: false,
      isPinching: false,
      isClosedFist: false,
      isPointing: false,
      isTwoFingerScroll: false,
      isPalmCursor: false,
      isThumbShortcut: false,
      fingerTapTriggered: false,
      twoHandPinchActive: false,
      twoHandOpenPalmsActive: false,
      twoHandClosedFistsActive: false,
      scrollDeltaY: 0,
      depthScaleDelta: 0,
      palmCursor: null,
      swipeDirection: null,
      dragDeltaX: 0,
      dragDeltaY: 0,
      rotationDeltaDeg: 0,
      twoHandScaleDelta: 0,
      twoHandRotationDeltaDeg: 0,
      pointer: null,
      activeGesture: 'None',
      locked: this.locked,
      timestampMs,
    };

    if (!enabled || hands.length === 0) {
      this.lastCenter = null;
      this.lastPalmSize = null;
      this.lastScrollY = null;
      this.lastIndexY = null;
      this.lastRotDeg = null;
      this.lastTwoDist = null;
      this.lastTwoAngleDeg = null;
      this.machine.update([], timestampMs, false);
      return { manipulation: empty, rawPhase6Gesture: 'none', holdProgress: 0 };
    }

    // Filter by preferred handedness if single-hand preference is active
    const filtered =
      preferred === 'both'
        ? hands
        : hands.filter((h) => h.handedness.toLowerCase() === preferred);
    const activeHands = filtered.length > 0 ? filtered : hands;

    const toPts = (h: TrackedHand): Point3D[] =>
      h.landmarks.map((pt) => ({ x: pt.x, y: pt.y, z: pt.z ?? 0 }));

    const primary = activeHands[0];
    const lm0 = toPts(primary);
    if (lm0.length < 21) {
      return { manipulation: empty, rawPhase6Gesture: 'none', holdProgress: 0 };
    }

    const palmSize = Math.max(0.05, dist2(lm0[0], lm0[9]));
    const pinchRatio = dist2(lm0[4], lm0[8]) / palmSize;
    const indexExt = isExtended(lm0, 8, 6, 5);
    const middleExt = isExtended(lm0, 12, 10, 9);
    const ringExt = isExtended(lm0, 16, 14, 13);
    const pinkyExt = isExtended(lm0, 20, 18, 17);
    const thumbExt = isThumbOut(lm0);
    const extCount = [indexExt, middleExt, ringExt, pinkyExt].filter(Boolean).length;

    const isClosedFist = extCount === 0 && !thumbExt;
    const isOpenPalm = extCount === 4 && thumbExt;
    const isPinching = pinchRatio < pinchThresh;
    const isPointing = indexExt && !middleExt && !ringExt && !pinkyExt && !isPinching;
    const isTwoFingerScroll = indexExt && middleExt && !ringExt && !pinkyExt && !isPinching;
    const isThumbShortcut = extCount === 0 && thumbExt && !isPinching;
    const isPalmCursor = isOpenPalm;

    // Fist pause/unlock toggle with cooldown so conflicts don't flicker
    if (isClosedFist && timestampMs > this.lockCooldownUntilMs) {
      this.locked = true;
      this.machine.setLocked(true);
      this.lockCooldownUntilMs = timestampMs + 900;
    } else if (isOpenPalm && this.locked && timestampMs > this.lockCooldownUntilMs) {
      this.locked = false;
      this.machine.setLocked(false);
      this.lockCooldownUntilMs = timestampMs + 900;
    }

    const machineOut = this.machine.update(
      activeHands.map(toPts),
      timestampMs,
      !this.locked,
    );

    const activeHandedness: SpatialManipulationState['activeHandedness'] =
      activeHands.length >= 2 ? 'Both' : primary.handedness;
    const avgConfidence =
      activeHands.reduce((sum, h) => sum + (h.confidence || 0.7), 0) / activeHands.length;

    let dragDeltaX = 0;
    let dragDeltaY = 0;
    let scrollDeltaY = 0;
    let depthScaleDelta = 0;
    let fingerTapTriggered = false;
    let rotationDeltaDeg = 0;
    let twoHandScaleDelta = 0;
    let twoHandRotationDeltaDeg = 0;
    let twoHandPinchActive = false;
    let twoHandOpenPalmsActive = false;
    let twoHandClosedFistsActive = false;
    let swipeDirection: 'left' | 'right' | null = null;
    let pointer: { x: number; y: number } | null = null;
    let palmCursor: { x: number; y: number } | null = null;

    if (activeHands.length >= 2) {
      const h1 = activeHands[1];
      const lm1 = toPts(h1);
      if (lm1.length >= 21) {
        const p1Size = Math.max(0.05, dist2(lm1[0], lm1[9]));
        const p1Pinch = dist2(lm1[4], lm1[8]) / p1Size < pinchThresh;
        const p1Idx = isExtended(lm1, 8, 6, 5);
        const p1Mid = isExtended(lm1, 12, 10, 9);
        const p1Ring = isExtended(lm1, 16, 14, 13);
        const p1Pinky = isExtended(lm1, 20, 18, 17);
        const p1Thumb = isThumbOut(lm1);
        const p1Ext = [p1Idx, p1Mid, p1Ring, p1Pinky].filter(Boolean).length;

        twoHandPinchActive = isPinching && p1Pinch;
        twoHandOpenPalmsActive = isOpenPalm && p1Ext === 4 && p1Thumb;
        twoHandClosedFistsActive = isClosedFist && p1Ext === 0 && !p1Thumb;

        const c0 = { x: lm0[9].x, y: lm0[9].y };
        const c1 = { x: lm1[9].x, y: lm1[9].y };
        const dist = Math.hypot(c1.x - c0.x, c1.y - c0.y);
        const angleDeg = (Math.atan2(c1.y - c0.y, c1.x - c0.x) * 180) / Math.PI;

        if (this.lastTwoDist !== null) {
          twoHandScaleDelta = (dist - this.lastTwoDist) * sens * 2.4;
        }
        if (this.lastTwoAngleDeg !== null) {
          let dA = angleDeg - this.lastTwoAngleDeg;
          if (dA > 180) dA -= 360;
          if (dA < -180) dA += 360;
          twoHandRotationDeltaDeg = dA * sens;
        }
        this.lastTwoDist = dist;
        this.lastTwoAngleDeg = angleDeg;
        this.lastCenter = null;
        this.lastPalmSize = null;
        this.lastScrollY = null;
        this.lastIndexY = null;
        this.lastRotDeg = null;
      }
    } else if (!this.locked) {
      this.lastTwoDist = null;
      this.lastTwoAngleDeg = null;

      const center = { x: lm0[9].x, y: lm0[9].y };
      // Depth push/pull scale delta via palm span change
      if (this.lastPalmSize !== null) {
        const dPalm = palmSize - this.lastPalmSize;
        if (Math.abs(dPalm) > 0.004 && Math.abs(dPalm) < 0.08) {
          depthScaleDelta = dPalm * sens * 6.0;
        }
      }
      this.lastPalmSize = palmSize;

      if (this.lastCenter && isPinching) {
        dragDeltaX = (center.x - this.lastCenter.x) * sens;
        dragDeltaY = (center.y - this.lastCenter.y) * sens;
      }
      if (this.lastRotDeg !== null && !isClosedFist) {
        let dR = primary.palmRotationDeg - this.lastRotDeg;
        if (dR > 180) dR -= 360;
        if (dR < -180) dR += 360;
        if (Math.abs(dR) > 0.6 && Math.abs(dR) < 40) {
          rotationDeltaDeg = dR * sens;
        }
      }
      this.lastCenter = center;
      this.lastRotDeg = primary.palmRotationDeg;

      // Two-finger vertical scroll
      if (isTwoFingerScroll) {
        const midY = (lm0[8].y + lm0[12].y) / 2;
        if (this.lastScrollY !== null) {
          const dy = midY - this.lastScrollY;
          if (Math.abs(dy) > 0.004) {
            scrollDeltaY = dy * sens * 320;
          }
        }
        this.lastScrollY = midY;
      } else {
        this.lastScrollY = null;
      }

      // Finger tap click detection (quick downward index tip impulse while pointing)
      if (isPointing) {
        const iy = lm0[8].y;
        if (this.lastIndexY !== null) {
          const vy = iy - this.lastIndexY;
          if (vy > 0.048 && timestampMs - this.lastTapMs > 550) {
            fingerTapTriggered = true;
            this.lastTapMs = timestampMs;
          }
        }
        this.lastIndexY = iy;
      } else {
        this.lastIndexY = null;
      }

      // Horizontal swipe (open palm or flat hand sweep) to cycle panels
      if (!isPinching && !isPointing && !isTwoFingerScroll) {
        this.xSwipeHistory.push({ x: center.x, t: timestampMs });
        this.xSwipeHistory = this.xSwipeHistory.filter((p) => timestampMs - p.t <= 480);
        if (this.xSwipeHistory.length >= 4 && timestampMs - this.lastSwipeMs > 750) {
          const dxTotal = center.x - this.xSwipeHistory[0].x;
          if (Math.abs(dxTotal) >= swipeThresh) {
            swipeDirection = dxTotal > 0 ? 'right' : 'left';
            this.lastSwipeMs = timestampMs;
            this.xSwipeHistory = [];
          }
        }
      } else {
        this.xSwipeHistory = [];
      }

      if (isPointing || isPinching) {
        pointer = { x: lm0[8].x, y: lm0[8].y };
      }
      if (isPalmCursor) {
        palmCursor = { x: center.x, y: center.y };
      }
    } else {
      this.lastCenter = null;
      this.lastPalmSize = null;
      this.lastScrollY = null;
      this.lastIndexY = null;
      this.lastRotDeg = null;
      this.lastTwoDist = null;
      this.lastTwoAngleDeg = null;
      this.xSwipeHistory = [];
    }

    const activeGesture = activeHands.length >= 2
      ? twoHandOpenPalmsActive
        ? 'Two-hand open palms'
        : twoHandClosedFistsActive
          ? 'Two-hand close fists'
          : twoHandPinchActive
            ? 'Two-hand pinch'
            : 'Two-hand scale'
      : this.locked
        ? 'Paused (Closed fist)'
        : swipeDirection
          ? swipeDirection === 'right'
            ? 'Swipe right'
            : 'Swipe left'
          : fingerTapTriggered
            ? 'Finger tap'
            : isTwoFingerScroll
              ? 'Two-finger scroll'
              : isPinching
                ? 'Pinch grab'
                : isPointing
                  ? 'Pointing'
                  : isThumbShortcut
                    ? 'Thumb shortcut'
                    : isOpenPalm
                      ? 'Open palm'
                      : isClosedFist
                        ? 'Closed fist'
                        : primary.gesture || 'Tracking';

    return {
      manipulation: {
        handCount: activeHands.length,
        activeHandedness,
        confidence: avgConfidence,
        isOpenPalm,
        isPinching,
        isClosedFist,
        isPointing,
        isTwoFingerScroll,
        isPalmCursor,
        isThumbShortcut,
        fingerTapTriggered,
        twoHandPinchActive,
        twoHandOpenPalmsActive,
        twoHandClosedFistsActive,
        scrollDeltaY,
        depthScaleDelta,
        palmCursor,
        swipeDirection,
        dragDeltaX,
        dragDeltaY,
        rotationDeltaDeg,
        twoHandScaleDelta,
        twoHandRotationDeltaDeg,
        pointer,
        activeGesture,
        locked: this.locked,
        timestampMs,
      },
      rawPhase6Gesture: machineOut.rawGesture,
      holdProgress: machineOut.holdProgress,
    };
  }
}
