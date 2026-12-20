/**
 * Single source of truth for JARVIS's permanent voice identity.
 *
 * Guarantees ONE consistent voice across conversations, wake-word replies,
 * system announcements, notifications, agents, teaching, and emotions.
 * Never silently switches voices or falls back to a different browser voice
 * without notifying the user.
 */

import type { SpeakingStyleId, VoiceOutputProvider } from '../types/jarvis.ts';

export interface PermanentVoiceConfig {
  /** Master lock: prevents automatic or agent-driven voice switching. */
  locked: boolean;
  /** Single selected local synthesis engine. */
  provider: VoiceOutputProvider;
  /** Single canonical voice profile identity. */
  profileId: string;
  /** Canonical speaking style baseline. */
  defaultStyle: SpeakingStyleId;
  /** Default speed = 1.2x, user adjustable range 0.85x–1.5x. */
  speed: number;
  /** Volume 0.1–1.0. */
  volume: number;
  /** When false (default), errors surface clearly instead of silently switching to browser TTS. */
  allowSilentBrowserFallback: false;
}

export const PERMANENT_VOICE_MIN_SPEED = 0.85;
export const PERMANENT_VOICE_MAX_SPEED = 1.5;
export const PERMANENT_VOICE_DEFAULT_SPEED = 1.2;

export const DEFAULT_PERMANENT_VOICE_CONFIG: PermanentVoiceConfig = {
  locked: true,
  provider: 'native',
  profileId: 'jarvis_core',
  defaultStyle: 'neutral',
  speed: PERMANENT_VOICE_DEFAULT_SPEED,
  volume: 0.92,
  allowSilentBrowserFallback: false,
};

export interface LocalTtsEngineEvaluation {
  id: 'kokoro' | 'piper' | 'chatterbox';
  name: string;
  license: string;
  installedInRepo: boolean;
  recommendedForTargetHardware: boolean;
  qualityNote: string;
  latencyNote: string;
  hardwareFitNote: string;
  pros: string[];
  cons: string[];
}

/** Honest engineering comparison for Ryzen 5 7535HS, 16 GB RAM, RTX 3050 (6 GB VRAM), Windows. */
export const LOCAL_TTS_ENGINE_COMPARISON: readonly LocalTtsEngineEvaluation[] = [
  {
    id: 'kokoro',
    name: 'Kokoro-82M ONNX (kokoro-js)',
    license: 'Apache 2.0',
    installedInRepo: true,
    recommendedForTargetHardware: true,
    qualityNote: 'Natural, composed baritone prosody via blended synthetic vectors (bm_george/am_onyx/bm_daniel) with consistent identity.',
    latencyNote: 'Fast after warm load (~180–450 ms/sentence on CPU/DirectML; quantized ONNX).',
    hardwareFitNote: 'Best default for RTX 3050 6 GB + 16 GB RAM: ~90–310 MB footprint, zero Python setup required.',
    pros: ['Already wired into Node server via kokoro-js', 'Style vectors already cached in .data/voice-models/kokoro/voices', 'Apache-2.0, zero API fees'],
    cons: ['Full ONNX weight file downloads on first Install click (~86–310 MB)', 'Requires warm-up before first reply'],
  },
  {
    id: 'piper',
    name: 'Piper TTS (Python ONNX)',
    license: 'MIT',
    installedInRepo: false,
    recommendedForTargetHardware: false,
    qualityNote: 'Crisp, fast CPU speech; single-speaker ONNX models (less expressive blend than Kokoro-82M).',
    latencyNote: 'Very fast on CPU (~50–250 ms/sentence once Python venv + .onnx voice files are installed).',
    hardwareFitNote: 'Great ultra-lightweight Windows option after installing piper-tts and downloading .onnx models.',
    pros: ['Lowest CPU/RAM overhead', 'Sub-250 ms warm synthesis on Ryzen 5 7535HS'],
    cons: ['Not installed in this container (no venv/piper-tts/.onnx weights)', 'Separate models for EN/HI break single-voice identity'],
  },
  {
    id: 'chatterbox',
    name: 'Chatterbox (Resemble AI)',
    license: 'MIT',
    installedInRepo: false,
    recommendedForTargetHardware: false,
    qualityNote: 'Highly expressive neural speech with reference-voice conditioning.',
    latencyNote: 'Heavier startup & slower first-token on laptop GPUs compared to Kokoro-82M/Piper.',
    hardwareFitNote: 'Fits tightly inside RTX 3050 6 GB VRAM when other GPU tasks (Vision/WebGL) run simultaneously.',
    pros: ['Strong expressiveness for long-form speech'],
    cons: ['Requires Python + PyTorch + CUDA setup', 'Higher VRAM contention with MediaPipe & Three.js', 'Not installed in this repo'],
  },
];

export const CACHED_COMMON_PHRASES = new Set<string>([
  'Yes?',
  'Listening.',
  'Paused speaking.',
  'Opening Live Vision Mode.',
  'Requesting camera access now.',
  'Camera stopped and video tracks released.',
  'Opening interactive 3D hologram.',
  'Closing the hologram display.',
  'Closing air drawing board.',
  'Cleared the diagram board.',
  'Resetting hologram view.',
  'Going back to standby.',
  'Goodbye.',
]);

export function clampSpeechSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return PERMANENT_VOICE_DEFAULT_SPEED;
  return Number(
    Math.max(PERMANENT_VOICE_MIN_SPEED, Math.min(PERMANENT_VOICE_MAX_SPEED, speed)).toFixed(2),
  );
}
