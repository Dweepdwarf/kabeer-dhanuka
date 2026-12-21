/**
 * Exclusive Sphere Hand-Control Service for VISION.
 *
 * Strict architectural separation of three independent systems:
 *  1. Background Camera Perception (VisionOrchestrator)
 *  2. General Gesture Recognition (SpatialGestureBridge)
 *  3. Exclusive Sphere Hand Control (this service)
 *
 * Rules:
 *  - Inactive (`active: false`) by default. Normal hand movements NEVER move,
 *    rotate, scale, or distort the AtomicSphere.
 *  - Activated ONLY by the explicit voice command:
 *      "Jarvis, hand me over the sphere control."
 *    (or explicit manual toggle in Spatial Settings).
 *  - Confirmation phrase on activation:
 *      "Sphere control transferred. You have control."
 *  - Released by:
 *      "Jarvis, release sphere control." / "Return sphere control." /
 *      "Stop manual sphere control."
 *  - Releasing sphere control restores automatic sphere behaviour while
 *    leaving background camera perception running uninterrupted.
 */

import type { SpatialManipulationState } from '../../types/vision';

export const SPHERE_CONTROL_TRANSFER_REPLY = 'Sphere control transferred. You have control.';
export const SPHERE_CONTROL_RELEASE_REPLY = 'Sphere control returned. Automatic behaviour restored.';

export interface SphereControlState {
  active: boolean;
  isGrabbed: boolean;
  offsetX: number;
  offsetY: number;
  rotX: number;
  rotY: number;
  scale: number;
  /** -0.6 (compressed) to +1.0 (expanded particles) */
  particleSpread: number;
  lastAction: string;
  trackingLost: boolean;
  activatedAtIso: string | null;
  lastUpdatedMs: number;
}

type SphereControlListener = (state: SphereControlState) => void;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function matchSphereControlVoiceCommand(raw: string): {
  matched: boolean;
  action?: 'activate' | 'release';
  reply?: string;
} {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[.!?,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return { matched: false };

  // Explicit activation phrase(s)
  if (
    /^(?:hey\s+|ok\s+)?(?:jarvis|vision)\s+hand\s+me\s+(?:over\s+)?(?:the\s+)?sphere\s+control$/.test(cleaned) ||
    /^(?:hand\s+me\s+over\s+(?:the\s+)?sphere\s+control|transfer\s+sphere\s+control(?:\s+to\s+me)?|give\s+me\s+(?:the\s+)?sphere\s+control)$/.test(cleaned)
  ) {
    return {
      matched: true,
      action: 'activate',
      reply: SPHERE_CONTROL_TRANSFER_REPLY,
    };
  }

  // Explicit release phrases
  if (
    /^(?:(?:hey\s+|ok\s+)?(?:jarvis|vision)\s+)?(?:release|return|stop\s+manual|end\s+manual|give\s+back|exit)\s+(?:the\s+)?sphere\s+control$/.test(cleaned)
  ) {
    return {
      matched: true,
      action: 'release',
      reply: SPHERE_CONTROL_RELEASE_REPLY,
    };
  }

  return { matched: false };
}

class SphereControlServiceImpl {
  private state: SphereControlState = {
    active: false,
    isGrabbed: false,
    offsetX: 0,
    offsetY: 0,
    rotX: 0,
    rotY: 0,
    scale: 1.0,
    particleSpread: 0,
    lastAction: 'Automatic',
    trackingLost: false,
    activatedAtIso: null,
    lastUpdatedMs: 0,
  };

  private listeners = new Set<SphereControlListener>();

  subscribe(listener: SphereControlListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const cb of this.listeners) cb(this.state);
  }

  getState(): SphereControlState {
    return this.state;
  }

  activate(): SphereControlState {
    this.state = {
      active: true,
      isGrabbed: false,
      offsetX: 0,
      offsetY: 0,
      rotX: 0,
      rotY: 0,
      scale: 1.0,
      particleSpread: 0,
      lastAction: 'Ready for hand input',
      trackingLost: false,
      activatedAtIso: new Date().toISOString(),
      lastUpdatedMs: Date.now(),
    };
    this.emit();
    return this.state;
  }

  release(): SphereControlState {
    this.state = {
      active: false,
      isGrabbed: false,
      offsetX: 0,
      offsetY: 0,
      rotX: 0,
      rotY: 0,
      scale: 1.0,
      particleSpread: 0,
      lastAction: 'Automatic',
      trackingLost: false,
      activatedAtIso: null,
      lastUpdatedMs: Date.now(),
    };
    this.emit();
    return this.state;
  }

  resetTransform(): void {
    if (!this.state.active) return;
    this.state = {
      ...this.state,
      offsetX: 0,
      offsetY: 0,
      rotX: 0,
      rotY: 0,
      scale: 1.0,
      particleSpread: 0,
      isGrabbed: false,
      lastAction: 'Centered',
      lastUpdatedMs: Date.now(),
    };
    this.emit();
  }

  /**
   * Consumes real hand manipulation telemetry ONLY when exclusive mode is active.
   * When inactive, strictly returns current unchanged state (never affects sphere).
   */
  applyManipulation(m: SpatialManipulationState | null, timestampMs = Date.now()): SphereControlState {
    if (!this.state.active) return this.state;

    if (!m || m.handCount === 0) {
      if (!this.state.trackingLost || this.state.isGrabbed) {
        this.state = {
          ...this.state,
          isGrabbed: false,
          trackingLost: true,
          lastAction: 'Tracking paused (no hand)',
          lastUpdatedMs: timestampMs,
        };
        this.emit();
      }
      return this.state;
    }

    let { offsetX, offsetY, rotX, rotY, scale, particleSpread, isGrabbed, lastAction } = this.state;

    if (m.handCount >= 2) {
      if (m.twoHandOpenPalmsActive) {
        particleSpread = clamp(particleSpread + 0.04, -0.6, 1.0);
        lastAction = 'Expanding particles (both palms open)';
      } else if (m.twoHandClosedFistsActive) {
        particleSpread = clamp(particleSpread - 0.04, -0.6, 1.0);
        lastAction = 'Compressing particles (both fists closed)';
      } else if (m.twoHandPinchActive) {
        scale = clamp(scale + m.twoHandScaleDelta * 1.1, 0.55, 1.85);
        particleSpread = clamp(particleSpread + m.twoHandScaleDelta * 0.55, -0.6, 1.0);
        lastAction = 'Two-hand pinch scale';
      } else {
        scale = clamp(scale + m.twoHandScaleDelta * 0.9, 0.55, 1.85);
        rotY += (m.twoHandRotationDeltaDeg * Math.PI) / 180;
        lastAction = 'Two-hand rotate / scale';
      }
      isGrabbed = false;
    } else {
      // Single-hand exclusive sphere gestures
      if (m.isPinching) {
        isGrabbed = true;
        offsetX = clamp(offsetX + m.dragDeltaX * 4.2, -2.6, 2.6);
        offsetY = clamp(offsetY - m.dragDeltaY * 3.6, -1.9, 1.9);
        scale = clamp(scale + m.depthScaleDelta * 1.4, 0.55, 1.85);
        lastAction = 'Pinch grab / move';
      } else {
        isGrabbed = false;
        if (Math.abs(m.depthScaleDelta) > 0.008) {
          scale = clamp(scale + m.depthScaleDelta * 1.2, 0.55, 1.85);
          lastAction = m.depthScaleDelta > 0 ? 'Push scale up' : 'Pull scale down';
        }
        if (Math.abs(m.rotationDeltaDeg) > 0.4) {
          rotY += (m.rotationDeltaDeg * Math.PI) / 180;
          lastAction = 'Rotate sphere';
        }
        if (m.swipeDirection) {
          rotY += m.swipeDirection === 'right' ? 0.65 : -0.65;
          lastAction = `Swipe ${m.swipeDirection}`;
        }
        if (m.isOpenPalm) {
          particleSpread = clamp(particleSpread + 0.015, -0.6, 1.0);
          lastAction = 'Open palm expand';
        } else if (m.isClosedFist) {
          particleSpread = clamp(particleSpread - 0.025, -0.6, 1.0);
          lastAction = 'Close hand compress';
        }
      }
    }

    this.state = {
      active: true,
      isGrabbed,
      offsetX: Number(offsetX.toFixed(4)),
      offsetY: Number(offsetY.toFixed(4)),
      rotX: Number(rotX.toFixed(4)),
      rotY: Number(rotY.toFixed(4)),
      scale: Number(scale.toFixed(4)),
      particleSpread: Number(particleSpread.toFixed(4)),
      lastAction,
      trackingLost: false,
      activatedAtIso: this.state.activatedAtIso,
      lastUpdatedMs: timestampMs,
    };
    this.emit();
    return this.state;
  }
}

export const sphereControlService = new SphereControlServiceImpl();
