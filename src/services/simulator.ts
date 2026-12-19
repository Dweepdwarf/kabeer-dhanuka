import type { EmotionKey } from '../types/jarvis';
import type { AssistantModelResponse } from './contracts';

/**
 * Local-only simulation engine for Phase 1.
 * Generates transparent preview responses and chooses fitting expressive states
 * without making any network calls or claiming live AI connectivity.
 */
export function simulateAssistantReply(prompt: string): AssistantModelResponse {
  const normalized = prompt.trim().toLowerCase();

  if (/\b(hello|hi|hey|good evening|good morning|jarvis)\b/.test(normalized)) {
    return {
      text: "Good evening. I'm running in interface preview mode right now, so no live AI model is connected yet. You can explore the sphere states, test simulated voice flows, or preview floating compact mode.",
      suggestedEmotion: 'empathy',
      source: 'simulation',
    };
  }

  if (/\b(email|gmail|inbox|mail)\b/.test(normalized)) {
    return {
      text: 'Email reading and drafting belong to a later integration stage. For now, the Email Agent slot in the Agents section holds the planned workflow boundary without connecting to Gmail.',
      suggestedEmotion: 'analytical',
      source: 'simulation',
    };
  }

  if (/\b(whatsapp|message|text)\b/.test(normalized)) {
    return {
      text: 'WhatsApp assistance is intentionally disconnected in this build. Once you move to the integration stage, it can attach cleanly through the service contracts.',
      suggestedEmotion: 'calmness',
      source: 'simulation',
    };
  }

  if (/\b(float|desktop|windows|tauri|electron|overlay)\b/.test(normalized)) {
    return {
      text: 'Browser tabs cannot float above other Windows applications on their own. Use the Floating Mode toggle to preview the compact draggable sphere here, and open Settings to review the planned Tauri or Electron desktop architecture.',
      suggestedEmotion: 'focus',
      source: 'simulation',
    };
  }

  if (/\b(camera|hand|gesture|mediapipe|vision)\b/.test(normalized)) {
    return {
      text: 'Camera vision and MediaPipe hand tracking are previewed only as interface controls and permission consent flows right now. No live camera stream is captured or analyzed.',
      suggestedEmotion: 'curiosity',
      source: 'simulation',
    };
  }

  if (/\b(angry|mad|frustrat|annoy|error|bug)\b/.test(normalized)) {
    return {
      text: 'I shifted the sphere to a restrained expressive tone to preview emotional feedback. Real conversational awareness will arrive when a language model is wired in.',
      suggestedEmotion: 'concern',
      source: 'simulation',
    };
  }

  if (/\b(happy|great|awesome|love|beautiful|nice|cool)\b/.test(normalized)) {
    return {
      text: 'Thank you. I transitioned the sphere into a warmer golden-violet resonance to demonstrate the simulated expression system.',
      suggestedEmotion: 'happiness',
      source: 'simulation',
    };
  }

  if (/\b(sleep|tired|rest|goodnight|night)\b/.test(normalized)) {
    return {
      text: 'I can soften into a quieter cadence whenever you wish. Try choosing the Sleeping interaction state in the sphere controller to preview the dimmed resting mode.',
      suggestedEmotion: 'sleepiness',
      source: 'simulation',
    };
  }

  if (/\b(think|plan|study|research|analyze|explain)\b/.test(normalized)) {
    return {
      text: 'Simulated reasoning complete. In this frontend phase, prompts trigger visual state transitions (Listening, Thinking, Speaking) and store your thread locally in your browser without sending data anywhere.',
      suggestedEmotion: 'thinking',
      source: 'simulation',
    };
  }

  if (/\b(joke|funny|play|amuse)\b/.test(normalized)) {
    return {
      text: "My humor module is currently a polite placeholder. Still, shifting to a lighter orchid palette is a respectable start.",
      suggestedEmotion: 'amusement',
      source: 'simulation',
    };
  }

  const fallbackEmotions: EmotionKey[] = ['curiosity', 'confidence', 'analytical', 'neutral'];
  const picked = fallbackEmotions[prompt.length % fallbackEmotions.length];

  return {
    text: `Received "${prompt.trim()}". This response is generated locally as part of the Phase 1 frontend simulation—no external AI APIs, keys, or desktop automations are connected yet.`,
    suggestedEmotion: picked,
    source: 'simulation',
  };
}

let audioCtx: AudioContext | null = null;

/**
 * Pure procedural Web Audio API chime for wake/send feedback (zero external audio files).
 */
export function playSubtleChime(kind: 'wake' | 'reply' | 'soft' = 'wake'): void {
  try {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;

    if (!audioCtx) {
      audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = 'sine';
    if (kind === 'wake') {
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(660, now + 0.14);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.032, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    } else if (kind === 'reply') {
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.exponentialRampToValueAtTime(392, now + 0.16);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.022, now + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    } else {
      osc.frequency.setValueAtTime(330, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.018, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    }

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.32);
  } catch {
    // Ignore audio errors on restricted devices
  }
}

export function formatTimeShort(date = new Date()): string {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function createId(prefix = 'id'): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}
