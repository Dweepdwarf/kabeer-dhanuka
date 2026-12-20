/**
 * JARVIS Phase 2 — Original Metallic Robotic DSP Chain.
 *
 * Pure Float32 PCM processor (sample-accurate, zero clipping, safe for Node tests
 * and real-time browser AudioWorklet/Web Audio playback).
 *
 * Voice identity note: original synthesized robotic timbre only — does NOT
 * clone any real person or copyrighted character. Optional own-voice profile
 * metadata requires explicit user ownership confirmation.
 */

export type MetallicPresetId =
  | 'ultron_metallic'
  | 'clean_jarvis'
  | 'deep_machine'
  | 'soft_assistant'
  | 'custom';

export interface MetallicDspParams {
  preset: MetallicPresetId;
  /** Master macro knob (0..100) scaling resonance, ring mod, grit & sheen */
  metallicIntensity: number;
  /** Output pitch ratio (0.65 = deep, 1.0 = neutral, 1.25 = higher) */
  pitchRatio: number;
  /** Formant shift in semitones (-6..+6) */
  formantShiftSemitones: number;
  /** Light ring modulation carrier frequency in Hz (20..220) */
  ringModFreqHz: number;
  /** Ring modulation wet blend (0..0.6) */
  ringModDepth: number;
  /** Hollow metal comb filter delay in ms (5..15) */
  combDelayMs: number;
  /** Comb filter feedback resonance (0..0.82) */
  combFeedback: number;
  /** Comb wet blend (0..0.8) */
  combMix: number;
  /** Subtle bit-crush resolution (4..16 bits; 16 = off) */
  bitDepth: number;
  /** Soft saturation drive (1.0..4.0) */
  saturationDrive: number;
  /** Second detuned voice layer delay in ms (2..18) */
  doubleLayerDelayMs: number;
  /** Second layer pitch ratio offset (e.g. 0.985) */
  doubleLayerRatio: number;
  /** Second layer mix (0..0.6) */
  doubleLayerMix: number;
  /** Tight small-room metal reverb wet blend (0..0.6) */
  reverbMix: number;
  /** EQ: Low-mid body boost dB (-6..+10) */
  eqLowMidDb: number;
  /** EQ: Presence clarity boost dB (-6..+10) */
  eqPresenceDb: number;
  /** EQ: Gentle high sheen dB (-6..+8) */
  eqHighSheenDb: number;
  /** Playback speed multiplier (0.7..1.4) */
  speed: number;
  /** Master output gain (0..1.2) */
  volume: number;
}

export const METALLIC_PRESETS: Record<MetallicPresetId, { label: string; description: string; params: MetallicDspParams }> = {
  ultron_metallic: {
    label: 'Ultron Metallic',
    description: 'Deep hollow steel resonance, subtle ring mod, detuned double layer, crisp presence.',
    params: {
      preset: 'ultron_metallic',
      metallicIntensity: 78,
      pitchRatio: 0.86,
      formantShiftSemitones: -2.4,
      ringModFreqHz: 68,
      ringModDepth: 0.22,
      combDelayMs: 9.5,
      combFeedback: 0.62,
      combMix: 0.42,
      bitDepth: 11,
      saturationDrive: 1.65,
      doubleLayerDelayMs: 7.0,
      doubleLayerRatio: 0.986,
      doubleLayerMix: 0.34,
      reverbMix: 0.24,
      eqLowMidDb: 4.0,
      eqPresenceDb: 4.5,
      eqHighSheenDb: 2.5,
      speed: 1.0,
      volume: 0.92,
    },
  },
  clean_jarvis: {
    label: 'Clean Jarvis',
    description: 'Crisp, composed assistant clarity with delicate metallic sheen.',
    params: {
      preset: 'clean_jarvis',
      metallicIntensity: 26,
      pitchRatio: 0.96,
      formantShiftSemitones: -0.6,
      ringModFreqHz: 48,
      ringModDepth: 0.06,
      combDelayMs: 6.5,
      combFeedback: 0.28,
      combMix: 0.16,
      bitDepth: 15,
      saturationDrive: 1.15,
      doubleLayerDelayMs: 4.5,
      doubleLayerRatio: 0.994,
      doubleLayerMix: 0.14,
      reverbMix: 0.14,
      eqLowMidDb: 1.8,
      eqPresenceDb: 3.0,
      eqHighSheenDb: 2.0,
      speed: 1.02,
      volume: 0.92,
    },
  },
  deep_machine: {
    label: 'Deep Machine',
    description: 'Sub-bass industrial resonance, heavier comb chamber, pronounced doubling.',
    params: {
      preset: 'deep_machine',
      metallicIntensity: 92,
      pitchRatio: 0.74,
      formantShiftSemitones: -4.2,
      ringModFreqHz: 52,
      ringModDepth: 0.30,
      combDelayMs: 13.5,
      combFeedback: 0.70,
      combMix: 0.52,
      bitDepth: 9,
      saturationDrive: 2.2,
      doubleLayerDelayMs: 11.0,
      doubleLayerRatio: 0.975,
      doubleLayerMix: 0.44,
      reverbMix: 0.30,
      eqLowMidDb: 6.0,
      eqPresenceDb: 3.5,
      eqHighSheenDb: 1.8,
      speed: 0.94,
      volume: 0.90,
    },
  },
  soft_assistant: {
    label: 'Soft Assistant',
    description: 'Warm, gentle clarity with minimal synthetic modulation.',
    params: {
      preset: 'soft_assistant',
      metallicIntensity: 10,
      pitchRatio: 1.0,
      formantShiftSemitones: 0,
      ringModFreqHz: 40,
      ringModDepth: 0.02,
      combDelayMs: 5.5,
      combFeedback: 0.12,
      combMix: 0.06,
      bitDepth: 16,
      saturationDrive: 1.02,
      doubleLayerDelayMs: 3.5,
      doubleLayerRatio: 0.997,
      doubleLayerMix: 0.05,
      reverbMix: 0.10,
      eqLowMidDb: 1.0,
      eqPresenceDb: 1.8,
      eqHighSheenDb: 1.5,
      speed: 1.0,
      volume: 0.92,
    },
  },
  custom: {
    label: 'Custom',
    description: 'User-tuned metallic DSP chain.',
    params: {
      preset: 'custom',
      metallicIntensity: 60,
      pitchRatio: 0.89,
      formantShiftSemitones: -1.8,
      ringModFreqHz: 62,
      ringModDepth: 0.18,
      combDelayMs: 8.5,
      combFeedback: 0.52,
      combMix: 0.34,
      bitDepth: 12,
      saturationDrive: 1.45,
      doubleLayerDelayMs: 6.0,
      doubleLayerRatio: 0.988,
      doubleLayerMix: 0.28,
      reverbMix: 0.20,
      eqLowMidDb: 3.0,
      eqPresenceDb: 3.8,
      eqHighSheenDb: 2.2,
      speed: 1.0,
      volume: 0.92,
    },
  },
};

export const DEFAULT_METALLIC_PARAMS: MetallicDspParams = {
  ...METALLIC_PRESETS.ultron_metallic.params,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * Scales DSP wet/resonance parameters smoothly from the 0..100 macro knob.
 */
export function applyMetallicIntensity(base: MetallicDspParams, intensity: number): MetallicDspParams {
  const m = clamp(intensity, 0, 100) / 100;
  return {
    ...base,
    metallicIntensity: clamp(intensity, 0, 100),
    ringModDepth: Number((m * 0.32).toFixed(3)),
    combFeedback: Number((0.08 + m * 0.64).toFixed(3)),
    combMix: Number((m * 0.56).toFixed(3)),
    bitDepth: Math.round(16 - m * 6.5),
    saturationDrive: Number((1.0 + m * 1.15).toFixed(2)),
    doubleLayerMix: Number((m * 0.44).toFixed(3)),
    reverbMix: Number((0.06 + m * 0.28).toFixed(3)),
    eqHighSheenDb: Number((0.5 + m * 3.0).toFixed(1)),
  };
}

export function sanitizeDspParams(raw: Partial<MetallicDspParams>): MetallicDspParams {
  const presetId: MetallicPresetId =
    raw.preset && raw.preset in METALLIC_PRESETS ? raw.preset : 'ultron_metallic';
  const base = METALLIC_PRESETS[presetId].params;
  return {
    preset: presetId,
    metallicIntensity: clamp(raw.metallicIntensity ?? base.metallicIntensity, 0, 100),
    pitchRatio: clamp(raw.pitchRatio ?? base.pitchRatio, 0.65, 1.3),
    formantShiftSemitones: clamp(raw.formantShiftSemitones ?? base.formantShiftSemitones, -6, 6),
    ringModFreqHz: clamp(raw.ringModFreqHz ?? base.ringModFreqHz, 20, 220),
    ringModDepth: clamp(raw.ringModDepth ?? base.ringModDepth, 0, 0.6),
    combDelayMs: clamp(raw.combDelayMs ?? base.combDelayMs, 5, 15),
    combFeedback: clamp(raw.combFeedback ?? base.combFeedback, 0, 0.82),
    combMix: clamp(raw.combMix ?? base.combMix, 0, 0.8),
    bitDepth: Math.round(clamp(raw.bitDepth ?? base.bitDepth, 4, 16)),
    saturationDrive: clamp(raw.saturationDrive ?? base.saturationDrive, 1, 4),
    doubleLayerDelayMs: clamp(raw.doubleLayerDelayMs ?? base.doubleLayerDelayMs, 2, 18),
    doubleLayerRatio: clamp(raw.doubleLayerRatio ?? base.doubleLayerRatio, 0.92, 1.05),
    doubleLayerMix: clamp(raw.doubleLayerMix ?? base.doubleLayerMix, 0, 0.6),
    reverbMix: clamp(raw.reverbMix ?? base.reverbMix, 0, 0.6),
    eqLowMidDb: clamp(raw.eqLowMidDb ?? base.eqLowMidDb, -6, 10),
    eqPresenceDb: clamp(raw.eqPresenceDb ?? base.eqPresenceDb, -6, 10),
    eqHighSheenDb: clamp(raw.eqHighSheenDb ?? base.eqHighSheenDb, -6, 8),
    speed: clamp(raw.speed ?? base.speed, 0.7, 1.4),
    volume: clamp(raw.volume ?? base.volume, 0, 1.2),
  };
}

interface BiquadState {
  b0: number; b1: number; b2: number; a1: number; a2: number;
  z1: number; z2: number;
}

function makePeakingBiquad(freqHz: number, q: number, gainDb: number, sampleRate: number): BiquadState {
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * clamp(freqHz, 40, sampleRate * 0.45)) / sampleRate;
  const alpha = Math.sin(w0) / (2 * q);
  const cosw0 = Math.cos(w0);
  const a0 = 1 + alpha / A;
  return {
    b0: (1 + alpha * A) / a0,
    b1: (-2 * cosw0) / a0,
    b2: (1 - alpha * A) / a0,
    a1: (-2 * cosw0) / a0,
    a2: (1 - alpha / A) / a0,
    z1: 0,
    z2: 0,
  };
}

function tickBiquad(st: BiquadState, x: number): number {
  const y = st.b0 * x + st.z1;
  st.z1 = st.b1 * x - st.a1 * y + st.z2;
  st.z2 = st.b2 * x - st.a2 * y;
  return y;
}

function softLimit(x: number): number {
  if (!Number.isFinite(x)) return 0;
  // Smooth brick-wall ceiling at ±0.96 preventing hard clipping
  if (Math.abs(x) <= 0.8) return x;
  const sign = x < 0 ? -1 : 1;
  const excess = Math.abs(x) - 0.8;
  return sign * (0.8 + 0.16 * Math.tanh(excess / 0.16));
}

/**
 * Full real-time sample-accurate Metallic DSP Chain on Float32 PCM buffers.
 * Guarantees no clipping (|out[i]| <= 0.96), no NaN/Inf, stable RMS.
 */
export function processMetallicDspBuffer(
  input: Float32Array,
  sampleRate: number,
  rawParams: Partial<MetallicDspParams> = DEFAULT_METALLIC_PARAMS,
): Float32Array {
  if (input.length === 0) return new Float32Array(0);
  const p = sanitizeDspParams(rawParams);
  const n = input.length;

  // 1. Pitch + formant ratio resampling (with subtle formant offset)
  const formantFactor = Math.pow(2, p.formantShiftSemitones / 24);
  const effectiveRatio = clamp(p.pitchRatio * (0.85 + 0.15 * formantFactor), 0.62, 1.38);

  const pitched = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const srcPos = i * effectiveRatio;
    const i0 = Math.floor(srcPos);
    const frac = srcPos - i0;
    const s0 = i0 < n ? input[i0] : input[(i0 % n)];
    const s1 = i0 + 1 < n ? input[i0 + 1] : input[((i0 + 1) % n)];
    // Gentle fade wrap if srcPos overshoots end
    const env = srcPos < n - 1 ? 1.0 : Math.max(0, 1.0 - (srcPos - (n - 1)) / Math.max(1, n * 0.25));
    pitched[i] = (s0 + (s1 - s0) * frac) * env;
  }

  // 2. Delay buffers for hollow metal comb (5..15 ms), detuned double layer, and tight metal reverb
  const combDelaySamples = Math.max(16, Math.round((p.combDelayMs / 1000) * sampleRate));
  const combBuf = new Float32Array(combDelaySamples);
  let combIdx = 0;

  const dblDelaySamples = Math.max(8, Math.round((p.doubleLayerDelayMs / 1000) * sampleRate));
  const verbTaps = [
    { delay: Math.max(24, Math.round(0.017 * sampleRate)), gain: 0.44 },
    { delay: Math.max(32, Math.round(0.023 * sampleRate)), gain: 0.34 },
    { delay: Math.max(40, Math.round(0.031 * sampleRate)), gain: 0.24 },
  ];
  const verbBufs = verbTaps.map((t) => ({
    buf: new Float32Array(t.delay),
    idx: 0,
    gain: t.gain,
  }));

  // 3. EQ stages: low-mid warmth (~320 Hz), vocal presence (~3000 Hz), high metallic sheen (~7500 Hz)
  const eqLowMid = makePeakingBiquad(320, 1.1, p.eqLowMidDb, sampleRate);
  const eqPresence = makePeakingBiquad(3000, 1.2, p.eqPresenceDb, sampleRate);
  const eqSheen = makePeakingBiquad(7500, 0.9, p.eqHighSheenDb, sampleRate);

  // Bit-crush step size
  const quantLevels = p.bitDepth >= 16 ? 0 : Math.pow(2, p.bitDepth - 1);
  const driveNorm = Math.tanh(p.saturationDrive);
  const intensityScale = p.metallicIntensity / 100;

  const output = new Float32Array(n);
  let peak = 0;

  for (let i = 0; i < n; i += 1) {
    let x = pitched[i];
    if (!Number.isFinite(x)) x = 0;

    // 4. Light ring modulation
    if (p.ringModDepth > 0.001) {
      const mod = Math.sin((2 * Math.PI * p.ringModFreqHz * i) / sampleRate);
      x = x * (1 - p.ringModDepth) + x * mod * p.ringModDepth;
    }

    // 5. Detuned second voice layer (a few ms apart)
    if (p.doubleLayerMix > 0.001) {
      const srcIdx = Math.max(0, i - dblDelaySamples);
      const detunedIdx = Math.floor(srcIdx * p.doubleLayerRatio) % n;
      x = x + pitched[detunedIdx] * p.doubleLayerMix * (0.6 + 0.4 * intensityScale);
    }

    // 6. Short comb filter (5..15 ms) for hollow metallic resonance
    const delayed = combBuf[combIdx];
    const combOut = x + delayed * p.combFeedback;
    combBuf[combIdx] = softLimit(combOut);
    combIdx = (combIdx + 1) % combDelaySamples;
    x = x * (1 - p.combMix * 0.65) + combOut * p.combMix;

    // 7. Subtle bit-crush + soft tanh saturation
    if (quantLevels > 0) {
      x = Math.round(x * quantLevels) / quantLevels;
    }
    x = Math.tanh(x * p.saturationDrive) / driveNorm;

    // 8. Tight small-room metal reverb
    if (p.reverbMix > 0.001) {
      let wet = 0;
      for (const tap of verbBufs) {
        const rv = tap.buf[tap.idx];
        tap.buf[tap.idx] = softLimit(x + rv * 0.36);
        tap.idx = (tap.idx + 1) % tap.buf.length;
        wet += rv * tap.gain;
      }
      x = x * (1 - p.reverbMix * 0.4) + wet * p.reverbMix;
    }

    // 9. EQ shaping
    x = tickBiquad(eqLowMid, x);
    x = tickBiquad(eqPresence, x);
    x = tickBiquad(eqSheen, x);

    // 10. Master volume & safe brick-wall soft limiter
    x = softLimit(x * clamp(p.volume, 0, 1.2) * dbToLinear(-1.5));
    output[i] = x;
    const abs = Math.abs(x);
    if (abs > peak) peak = abs;
  }

  // Final safety peak clamp guarantee
  if (peak > 0.96) {
    const scale = 0.96 / peak;
    for (let i = 0; i < n; i += 1) output[i] *= scale;
  }

  return output;
}

export function measurePcmStats(samples: Float32Array): {
  peak: number;
  rms: number;
  clippedCount: number;
  nanCount: number;
} {
  let peak = 0;
  let sumSq = 0;
  let clippedCount = 0;
  let nanCount = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i];
    if (!Number.isFinite(s)) {
      nanCount += 1;
      continue;
    }
    const abs = Math.abs(s);
    if (abs > peak) peak = abs;
    if (abs > 0.999) clippedCount += 1;
    sumSq += s * s;
  }
  const rms = samples.length > 0 ? Math.sqrt(sumSq / samples.length) : 0;
  return {
    peak: Number(peak.toFixed(4)),
    rms: Number(rms.toFixed(4)),
    clippedCount,
    nanCount,
  };
}

/**
 * Generates a synthetic voiced harmonic phrase for DSP benchmarking & unit tests
 * (zero external audio asset dependencies).
 */
export function synthesizeTestSpeechPcm(sampleRate = 16000, durationSec = 0.6): Float32Array {
  const len = Math.max(1, Math.round(sampleRate * durationSec));
  const out = new Float32Array(len);
  const f0 = 138;
  for (let i = 0; i < len; i += 1) {
    const t = i / sampleRate;
    const syll = 0.55 + 0.45 * Math.sin(2 * Math.PI * 3.8 * t);
    const voice =
      0.52 * Math.sin(2 * Math.PI * f0 * t) +
      0.28 * Math.sin(2 * Math.PI * f0 * 2 * t) +
      0.16 * Math.sin(2 * Math.PI * f0 * 3 * t) +
      0.08 * Math.sin(2 * Math.PI * f0 * 5 * t);
    const fadeIn = Math.min(1, t / 0.02);
    const fadeOut = Math.min(1, (durationSec - t) / 0.03);
    out[i] = softLimit(voice * syll * fadeIn * fadeOut * 0.72);
  }
  return out;
}

/**
 * Encodes Float32 PCM to standard 16-bit mono WAV bytes (for server/browser preview).
 */
export function encodePcmToWav(samples: Float32Array, sampleRate = 24000): Uint8Array {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    const s = clamp(samples[i], -0.98, 0.98);
    view.setInt16(offset, Math.round(s * 32767), true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

/**
 * Plays a short original metallic robotic preview in the browser using Web Audio API
 * (useful in Settings -> Voice & DSP to audition every slider live with <50ms start).
 */
export async function playBrowserMetallicPreview(
  params: Partial<MetallicDspParams>,
  text = 'Systems online. Metallic voice engine ready.',
  onAmplitude?: (level: number) => void,
): Promise<{ stop: () => void; firstAudioMs: number }> {
  const t0 = performance.now();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  await ctx.resume();

  // Synthesize an articulated robotic cadence tone carrier processed through the exact same DSP
  const duration = Math.min(2.2, Math.max(0.9, text.length * 0.032));
  const dry = synthesizeTestSpeechPcm(ctx.sampleRate, duration);
  const wet = processMetallicDspBuffer(dry, ctx.sampleRate, params);

  const audioBuffer = ctx.createBuffer(1, wet.length, ctx.sampleRate);
  audioBuffer.copyToChannel(wet as Float32Array<ArrayBuffer>, 0);

  const src = ctx.createBufferSource();
  src.buffer = audioBuffer;
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  const data = new Uint8Array(analyser.frequencyBinCount);

  src.connect(analyser);
  analyser.connect(ctx.destination);

  let stopped = false;
  let raf = 0;
  const poll = () => {
    if (stopped) return;
    analyser.getByteFrequencyData(data);
    let sum = 0;
    for (let i = 0; i < data.length; i += 1) sum += data[i];
    const avg = sum / Math.max(1, data.length) / 255;
    onAmplitude?.(Math.min(1, avg * 2.2));
    raf = requestAnimationFrame(poll);
  };

  src.start();
  const firstAudioMs = Number((performance.now() - t0).toFixed(2));
  poll();

  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    onAmplitude?.(0);
    try {
      src.stop();
      void ctx.close();
    } catch {
      // Ignore
    }
  };

  src.onended = stop;
  return { stop, firstAudioMs };
}
