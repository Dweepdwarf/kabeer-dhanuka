/**
 * Phase 6 — One Euro Filter + 0.3s Hold + Gesture Lock + Sphere/System Gesture State Machine.
 *
 * Maps every recognized gesture through the SAME action registry as voice commands.
 * Prevents accidental triggers during typing/talking with:
 * - One Euro low-pass smoothing (eliminates landmark jitter)
 * - 300 ms (0.3 s) continuous hold requirement
 * - Gesture lock & cooldown window
 */

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

/**
 * Standard One Euro Filter (Casiez et al., CHI 2012) for jitter-free, low-latency smoothing.
 */
export class OneEuroFilter {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private lastValue: number | null = null;
  private lastDeriv = 0;
  private lastTimeMs: number | null = null;

  constructor(minCutoff = 1.2, beta = 0.04, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
  }

  private alpha(cutoffHz: number, dtSec: number): number {
    const r = 2 * Math.PI * cutoffHz * dtSec;
    return r / (r + 1);
  }

  filter(value: number, timestampMs: number): number {
    if (this.lastValue === null || this.lastTimeMs === null) {
      this.lastValue = value;
      this.lastTimeMs = timestampMs;
      return value;
    }
    const dtSec = Math.max(1e-4, (timestampMs - this.lastTimeMs) / 1000);
    const rawDeriv = (value - this.lastValue) / dtSec;
    const ed = this.alpha(this.dCutoff, dtSec);
    const smoothDeriv = ed * rawDeriv + (1 - ed) * this.lastDeriv;

    const cutoff = this.minCutoff + this.beta * Math.abs(smoothDeriv);
    const a = this.alpha(cutoff, dtSec);
    const filtered = a * value + (1 - a) * this.lastValue;

    this.lastValue = filtered;
    this.lastDeriv = smoothDeriv;
    this.lastTimeMs = timestampMs;
    return filtered;
  }

  reset(): void {
    this.lastValue = null;
    this.lastDeriv = 0;
    this.lastTimeMs = null;
  }
}

export class LandmarkSmoother {
  private filters = new Map<string, OneEuroFilter>();
  private readonly minCutoff: number;
  private readonly beta: number;

  constructor(minCutoff = 1.4, beta = 0.06) {
    this.minCutoff = minCutoff;
    this.beta = beta;
  }

  smoothHand(handId: string, landmarks: Point3D[], timestampMs: number): Point3D[] {
    return landmarks.map((pt, i) => {
      const fx = this.get(`${handId}:${i}:x`);
      const fy = this.get(`${handId}:${i}:y`);
      const fz = this.get(`${handId}:${i}:z`);
      return {
        x: fx.filter(pt.x, timestampMs),
        y: fy.filter(pt.y, timestampMs),
        z: fz.filter(pt.z ?? 0, timestampMs),
      };
    });
  }

  private get(key: string): OneEuroFilter {
    let f = this.filters.get(key);
    if (!f) {
      f = new OneEuroFilter(this.minCutoff, this.beta);
      this.filters.set(key, f);
    }
    return f;
  }

  reset(): void {
    this.filters.clear();
  }
}

export type Phase6GestureId =
  | 'none'
  | 'open_palm_wake'
  | 'pinch_drag_rotate'
  | 'two_hand_spread'
  | 'two_hand_squeeze'
  | 'fist_mute_sleep'
  | 'push_zoom_in'
  | 'pull_zoom_out'
  | 'two_hand_pull_apart'
  | 'swipe_left'
  | 'swipe_right'
  | 'point_move'
  | 'point_pinch_click'
  | 'two_fingers_scroll'
  | 'thumbs_up_confirm'
  | 'palm_out_cancel';

export type UnifiedActionId =
  | 'sphere.wake_follow'
  | 'sphere.rotate_3d'
  | 'sphere.scale'
  | 'sphere.zoom'
  | 'sphere.expand_panels'
  | 'voice.mute_sleep'
  | 'ui.open_settings'
  | 'ui.close_settings'
  | 'pointer.move'
  | 'pointer.click'
  | 'pointer.scroll'
  | 'safety.confirm_ask'
  | 'safety.cancel_ask'
  | 'camera.kill';

export interface GestureActionBinding {
  gesture: Phase6GestureId;
  action: UnifiedActionId;
  label: string;
  category: 'sphere' | 'system';
  requiresHold: boolean;
}

/**
 * Shared Action Registry mapping gestures to the exact same action IDs used by voice commands.
 */
export const PHASE6_GESTURE_REGISTRY: readonly GestureActionBinding[] = [
  { gesture: 'open_palm_wake', action: 'sphere.wake_follow', label: 'Open palm → Wake & follow hand', category: 'sphere', requiresHold: true },
  { gesture: 'pinch_drag_rotate', action: 'sphere.rotate_3d', label: 'Pinch & drag → Rotate sphere 3D', category: 'sphere', requiresHold: false },
  { gesture: 'two_hand_spread', action: 'sphere.scale', label: 'Two-hand spread → Scale up', category: 'sphere', requiresHold: false },
  { gesture: 'two_hand_squeeze', action: 'sphere.scale', label: 'Two-hand squeeze → Scale down', category: 'sphere', requiresHold: false },
  { gesture: 'fist_mute_sleep', action: 'voice.mute_sleep', label: 'Closed fist → Mute / sleep', category: 'sphere', requiresHold: true },
  { gesture: 'push_zoom_in', action: 'sphere.zoom', label: 'Push hand → Zoom in', category: 'sphere', requiresHold: false },
  { gesture: 'pull_zoom_out', action: 'sphere.zoom', label: 'Pull hand → Zoom out', category: 'sphere', requiresHold: false },
  { gesture: 'two_hand_pull_apart', action: 'sphere.expand_panels', label: 'Two-hand pull apart → Expand into panels (Phase 7)', category: 'sphere', requiresHold: true },
  { gesture: 'swipe_left', action: 'ui.close_settings', label: 'Swipe left → Close settings panel', category: 'system', requiresHold: false },
  { gesture: 'swipe_right', action: 'ui.open_settings', label: 'Swipe right → Open settings panel', category: 'system', requiresHold: false },
  { gesture: 'point_move', action: 'pointer.move', label: 'Point → Move cursor', category: 'system', requiresHold: false },
  { gesture: 'point_pinch_click', action: 'pointer.click', label: 'Point + pinch → Click', category: 'system', requiresHold: true },
  { gesture: 'two_fingers_scroll', action: 'pointer.scroll', label: 'Two fingers → Scroll', category: 'system', requiresHold: false },
  { gesture: 'thumbs_up_confirm', action: 'safety.confirm_ask', label: 'Thumbs up → Confirm ASK action', category: 'system', requiresHold: true },
  { gesture: 'palm_out_cancel', action: 'safety.cancel_ask', label: 'Palm out → Cancel pending action', category: 'system', requiresHold: true },
] as const;

export interface GestureFrameOutput {
  rawGesture: Phase6GestureId;
  triggered: boolean;
  action: UnifiedActionId | null;
  holdProgress: number; // 0..1 toward 300ms hold rule
  locked: boolean;
  payload?: {
    dx?: number;
    dy?: number;
    dz?: number;
    scaleDelta?: number;
    pointerX?: number;
    pointerY?: number;
    scrollDelta?: number;
  };
}

function d2(a: Point3D, b: Point3D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function isExtended(lm: Point3D[], tip: number, pip: number, mcp: number): boolean {
  const wrist = lm[0];
  return d2(lm[tip], wrist) > d2(lm[pip], wrist) * 1.07 && d2(lm[tip], wrist) > d2(lm[mcp], wrist) * 1.18;
}

function isThumbUpExtended(lm: Point3D[]): boolean {
  const palm = { x: (lm[0].x + lm[5].x + lm[17].x) / 3, y: (lm[0].y + lm[5].y + lm[17].y) / 3, z: 0 };
  return d2(lm[4], palm) > d2(lm[2], palm) * 1.25;
}

export function classifyRawHandPose(lm: Point3D[]): Phase6GestureId {
  if (lm.length < 21) return 'none';
  const palmSize = Math.max(0.05, d2(lm[0], lm[9]));
  const thumb = isThumbUpExtended(lm);
  const index = isExtended(lm, 8, 6, 5);
  const middle = isExtended(lm, 12, 10, 9);
  const ring = isExtended(lm, 16, 14, 13);
  const pinky = isExtended(lm, 20, 18, 17);
  const extCount = [index, middle, ring, pinky].filter(Boolean).length;

  const pinchRatio = d2(lm[4], lm[8]) / palmSize;
  if (pinchRatio < 0.34 && (middle || ring || pinky)) {
    return 'pinch_drag_rotate';
  }
  if (extCount === 4 && thumb) {
    // Distinguish palm out (pushed forward / large z closer to camera) vs calm open palm
    if (Math.abs(lm[5].x - lm[17].x) > palmSize * 0.58 && (lm[9].z ?? 0) < -0.04) {
      return 'palm_out_cancel';
    }
    return 'open_palm_wake';
  }
  if (extCount === 0 && thumb && lm[4].y < lm[2].y - palmSize * 0.22) {
    return 'thumbs_up_confirm';
  }
  if (extCount === 0 && !thumb) {
    return 'fist_mute_sleep';
  }
  if (index && middle && !ring && !pinky) {
    return 'two_fingers_scroll';
  }
  if (index && !middle && !ring && !pinky) {
    return 'point_move';
  }
  return 'none';
}

export class GestureStateMachine {
  private readonly holdMs: number;
  private readonly cooldownMs: number;
  private locked = false;
  private smoother = new LandmarkSmoother(1.4, 0.06);

  private activeCandidate: Phase6GestureId = 'none';
  private candidateStartMs = 0;
  private lastTriggerMs = -Infinity;
  private lastCenter: Point3D | null = null;
  private lastTwoHandDist: number | null = null;
  private xHistory: Array<{ x: number; t: number }> = [];

  constructor(options?: { holdMs?: number; cooldownMs?: number }) {
    this.holdMs = options?.holdMs ?? 300; // Mandatory 0.3 s hold rule
    this.cooldownMs = options?.cooldownMs ?? 650;
  }

  setLocked(locked: boolean): void {
    this.locked = locked;
    if (locked) {
      this.activeCandidate = 'none';
      this.candidateStartMs = 0;
    }
  }

  isLocked(): boolean {
    return this.locked;
  }

  reset(): void {
    this.smoother.reset();
    this.activeCandidate = 'none';
    this.candidateStartMs = 0;
    this.lastCenter = null;
    this.lastTwoHandDist = null;
    this.xHistory = [];
  }

  update(hands: Point3D[][], timestampMs: number, enabled = true): GestureFrameOutput {
    if (!enabled || this.locked || hands.length === 0) {
      this.activeCandidate = 'none';
      this.lastCenter = null;
      this.lastTwoHandDist = null;
      return { rawGesture: 'none', triggered: false, action: null, holdProgress: 0, locked: this.locked };
    }

    const smoothedHands = hands.map((h, idx) => this.smoother.smoothHand(`h${idx}`, h, timestampMs));
    const h0 = smoothedHands[0];
    const c0: Point3D = { x: h0[9].x, y: h0[9].y, z: h0[9].z ?? 0 };

    // Continuous two-hand spread / squeeze / pull-apart
    if (smoothedHands.length >= 2) {
      const h1 = smoothedHands[1];
      const dist = d2(h0[9], h1[9]);
      const prev = this.lastTwoHandDist;
      this.lastTwoHandDist = dist;

      if (prev !== null) {
        const delta = dist - prev;
        if (dist > 0.62 && delta > 0.02) {
          return this.evaluateHold('two_hand_pull_apart', timestampMs, { scaleDelta: delta });
        }
        if (Math.abs(delta) > 0.025) {
          const g: Phase6GestureId = delta > 0 ? 'two_hand_spread' : 'two_hand_squeeze';
          return {
            rawGesture: g,
            triggered: true,
            action: 'sphere.scale',
            holdProgress: 1,
            locked: false,
            payload: { scaleDelta: delta },
          };
        }
      }
      return { rawGesture: 'none', triggered: false, action: null, holdProgress: 0, locked: false };
    }
    this.lastTwoHandDist = null;

    // Swipe detection (large deliberate horizontal sweep within 450ms)
    this.xHistory.push({ x: c0.x, t: timestampMs });
    this.xHistory = this.xHistory.filter((p) => timestampMs - p.t <= 450);
    if (this.xHistory.length >= 4) {
      const dxTotal = c0.x - this.xHistory[0].x;
      if (Math.abs(dxTotal) > 0.36 && timestampMs - this.lastTriggerMs > this.cooldownMs) {
        this.xHistory = [];
        this.lastTriggerMs = timestampMs;
        const isRight = dxTotal > 0;
        return {
          rawGesture: isRight ? 'swipe_right' : 'swipe_left',
          triggered: true,
          action: isRight ? 'ui.open_settings' : 'ui.close_settings',
          holdProgress: 1,
          locked: false,
          payload: { dx: dxTotal },
        };
      }
    }

    const rawGesture = classifyRawHandPose(h0);
    const prevCenter = this.lastCenter;
    this.lastCenter = c0;

    // Smooth continuous pinch-drag 3D rotation
    if (rawGesture === 'pinch_drag_rotate' && prevCenter) {
      const dx = c0.x - prevCenter.x;
      const dy = c0.y - prevCenter.y;
      if (Math.hypot(dx, dy) > 0.004) {
        return {
          rawGesture: 'pinch_drag_rotate',
          triggered: true,
          action: 'sphere.rotate_3d',
          holdProgress: 1,
          locked: false,
          payload: { dx, dy },
        };
      }
    }

    // Push/pull hand depth zoom
    if (rawGesture === 'open_palm_wake' && prevCenter && Math.abs(c0.z - prevCenter.z) > 0.045) {
      const dz = c0.z - prevCenter.z;
      return {
        rawGesture: dz < 0 ? 'push_zoom_in' : 'pull_zoom_out',
        triggered: true,
        action: 'sphere.zoom',
        holdProgress: 1,
        locked: false,
        payload: { dz },
      };
    }

    if (rawGesture === 'point_move') {
      return {
        rawGesture,
        triggered: true,
        action: 'pointer.move',
        holdProgress: 1,
        locked: false,
        payload: { pointerX: h0[8].x, pointerY: h0[8].y },
      };
    }

    if (rawGesture === 'two_fingers_scroll' && prevCenter && Math.abs(c0.y - prevCenter.y) > 0.008) {
      return {
        rawGesture,
        triggered: true,
        action: 'pointer.scroll',
        holdProgress: 1,
        locked: false,
        payload: { scrollDelta: (c0.y - prevCenter.y) * 400 },
      };
    }

    // Hold-gated discrete gestures (prevents typing/talking false triggers!)
    return this.evaluateHold(rawGesture, timestampMs);
  }

  private evaluateHold(
    gesture: Phase6GestureId,
    timestampMs: number,
    payload?: GestureFrameOutput['payload'],
  ): GestureFrameOutput {
    if (gesture === 'none') {
      this.activeCandidate = 'none';
      this.candidateStartMs = 0;
      return { rawGesture: 'none', triggered: false, action: null, holdProgress: 0, locked: false };
    }

    if (this.activeCandidate !== gesture) {
      this.activeCandidate = gesture;
      this.candidateStartMs = timestampMs;
      return { rawGesture: gesture, triggered: false, action: null, holdProgress: 0, locked: false };
    }

    const heldMs = timestampMs - this.candidateStartMs;
    const progress = Math.min(1, heldMs / this.holdMs);
    if (heldMs < this.holdMs) {
      return { rawGesture: gesture, triggered: false, action: null, holdProgress: progress, locked: false };
    }

    if (timestampMs - this.lastTriggerMs < this.cooldownMs) {
      return { rawGesture: gesture, triggered: false, action: null, holdProgress: 1, locked: false };
    }

    const binding = PHASE6_GESTURE_REGISTRY.find((b) => b.gesture === gesture);
    if (!binding) {
      return { rawGesture: gesture, triggered: false, action: null, holdProgress: 1, locked: false };
    }

    this.lastTriggerMs = timestampMs;
    this.candidateStartMs = timestampMs; // require fresh hold for repeat trigger
    return {
      rawGesture: gesture,
      triggered: true,
      action: binding.action,
      holdProgress: 1,
      locked: false,
      payload,
    };
  }
}
