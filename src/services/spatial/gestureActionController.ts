import type { GestureEvent, VisionSettings } from '../../types/vision';

export type MediaGestureAction =
  | { type: 'media_toggle_play'; label: string }
  | { type: 'media_seek'; seconds: number; label: string }
  | { type: 'media_volume'; deltaPercent: number; label: string }
  | { type: 'interaction_pause'; label: string }
  | { type: 'windows_bridge_request'; action: string; label: string; note: string };

export interface GestureDispatchResult {
  handled: boolean;
  action: MediaGestureAction | null;
  blockedReason?: string;
}

/**
 * Maps recognized hand gestures into safe media/YouTube or desktop bridge actions.
 * Strict honesty & permission rules:
 * - Requires explicit opt-in switches (`youtubeGesturesEnabled` or `globalGestureControlEnabled`).
 * - Never claims arbitrary Windows desktop apps were controlled without a live native bridge.
 */
export function resolveGestureAction(
  event: GestureEvent,
  settings: Pick<
    VisionSettings,
    'gestureActionsEnabled' | 'youtubeGesturesEnabled' | 'globalGestureControlEnabled'
  >,
): GestureDispatchResult {
  if (!settings.gestureActionsEnabled) {
    return { handled: false, action: null, blockedReason: 'Gesture actions disabled in Settings.' };
  }

  // YouTube / media gesture mappings (in-app media elements or native bridge when installed)
  if (settings.youtubeGesturesEnabled) {
    if (event.gesture === 'Open palm' || event.gesture === 'Stop gesture') {
      return {
        handled: true,
        action: { type: 'media_toggle_play', label: 'Toggle play / pause' },
      };
    }
    if (event.gesture === 'Swipe right') {
      return {
        handled: true,
        action: { type: 'media_seek', seconds: 10, label: 'Seek forward 10s' },
      };
    }
    if (event.gesture === 'Swipe left') {
      return {
        handled: true,
        action: { type: 'media_seek', seconds: -10, label: 'Seek back 10s' },
      };
    }
    if (event.gesture === 'Thumbs up') {
      return {
        handled: true,
        action: { type: 'media_volume', deltaPercent: 10, label: 'Volume +10%' },
      };
    }
    if (event.gesture === 'Thumbs down') {
      return {
        handled: true,
        action: { type: 'media_volume', deltaPercent: -10, label: 'Volume -10%' },
      };
    }
    if (event.gesture === 'Closed fist') {
      return {
        handled: true,
        action: { type: 'interaction_pause', label: 'Gesture interaction paused' },
      };
    }
  }

  // Global Windows desktop gesture bridge (requires master switch + honest bridge notice)
  if (settings.globalGestureControlEnabled) {
    if (event.gesture === 'Swipe left' || event.gesture === 'Swipe right') {
      const dir = event.gesture === 'Swipe right' ? 'next_window' : 'prev_window';
      return {
        handled: true,
        action: {
          type: 'windows_bridge_request',
          action: dir,
          label: event.gesture === 'Swipe right' ? 'Switch next window' : 'Switch previous window',
          note: 'External Windows window switching requires the native JARVIS Windows companion bridge.',
        },
      };
    }
    if (event.gesture === 'Two-hand spread') {
      return {
        handled: true,
        action: {
          type: 'windows_bridge_request',
          action: 'show_desktop_overview',
          label: 'Desktop task view',
          note: 'OS-level task view requires the native JARVIS Windows companion bridge.',
        },
      };
    }
  }

  return { handled: false, action: null };
}

/**
 * Applies a media gesture action to any active in-page HTMLMediaElement (video/audio).
 * Returns an honest status description noting browser sandbox boundaries for external YouTube tabs.
 */
export function executeLocalMediaAction(action: MediaGestureAction): {
  executedOnPage: boolean;
  message: string;
} {
  if (action.type === 'interaction_pause') {
    return { executedOnPage: true, message: action.label };
  }
  if (action.type === 'windows_bridge_request') {
    return { executedOnPage: false, message: action.note };
  }

  const media =
    typeof document !== 'undefined'
      ? (document.querySelector('video:not([data-jarvis-camera]), audio') as HTMLMediaElement | null)
      : null;

  if (!media) {
    return {
      executedOnPage: false,
      message: `${action.label} queued — no active in-page video/audio found. Controlling a separate YouTube browser tab or Windows app requires the native companion bridge.`,
    };
  }

  if (action.type === 'media_toggle_play') {
    if (media.paused) {
      void media.play().catch(() => {});
      return { executedOnPage: true, message: 'Playing in-page media' };
    }
    media.pause();
    return { executedOnPage: true, message: 'Paused in-page media' };
  }
  if (action.type === 'media_seek') {
    media.currentTime = Math.max(0, Math.min(media.duration || Infinity, media.currentTime + action.seconds));
    return { executedOnPage: true, message: action.label };
  }
  if (action.type === 'media_volume') {
    media.volume = Math.max(0, Math.min(1, media.volume + action.deltaPercent / 100));
    return { executedOnPage: true, message: `Volume ${Math.round(media.volume * 100)}%` };
  }
  return { executedOnPage: false, message: 'Unsupported action.' };
}
