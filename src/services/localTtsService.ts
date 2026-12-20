import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { EmotionKey } from '../types/jarvis.ts';
import {
  devanagariToIpa,
  sanitizeKokoroPhonemes,
  splitCodeSwitchedSegments,
} from './hindiG2p.ts';
import { detectSpokenLanguage } from './voiceEngine.ts';
import {
  DEFAULT_NATIVE_VOICE_PROFILE_ID,
  getNativeVoiceProfile,
  prepareTextForSpeech,
  resolveSpeakingStyleFromEmotion,
  resolveStyleBlend,
  type NativeLanguagePref,
  type SpeakingStyleKey,
  type VoiceBlendComponent,
} from './voiceProfiles.ts';

const execFileAsync = promisify(execFile);

export const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const KOKORO_SAMPLE_RATE = 24_000;
export const MAX_NATIVE_TTS_LENGTH = 2_400;
const VOICE_EMBEDDING_ROWS = 510;
const VOICE_EMBEDDING_DIM = 256;
const VOICE_BIN_EXPECTED_BYTES = VOICE_EMBEDDING_ROWS * VOICE_EMBEDDING_DIM * 4; // 522,240 bytes
const HF_VOICES_BASE = `https://huggingface.co/${KOKORO_MODEL_ID}/resolve/main/voices`;

/** All voice vectors used across JARVIS original synthetic blends. */
export const REQUIRED_JARVIS_VOICES = [
  'bm_george',
  'bm_lewis',
  'bm_daniel',
  'am_onyx',
  'hm_omega',
  'hm_psi',
] as const;

export type TtsQuantization = 'q8' | 'fp32' | 'q4';

export interface TtsBenchmarkResult {
  measuredAtIso: string;
  dtype: TtsQuantization;
  device: string;
  modelInitMs: number;
  englishSynthMs: number;
  englishDurationMs: number;
  englishRtf: number;
  hindiSynthMs: number;
  hindiDurationMs: number;
  hindiRtf: number;
  hinglishSynthMs: number;
  hinglishDurationMs: number;
  hinglishRtf: number;
  rssMemoryMb: number;
}

export interface LocalTtsStatus {
  engine: 'kokoro-onnx';
  engineLabel: string;
  license: string;
  modelId: string;
  dtype: TtsQuantization;
  device: 'cpu' | 'cuda' | 'dml';
  gpuDetected: boolean;
  gpuNote: string;
  platform: string;
  installed: boolean;
  loaded: boolean;
  loading: boolean;
  installing: boolean;
  installProgress: number;
  installStage: string | null;
  lastError: string | null;
  modelDir: string;
  modelCacheBytes: number;
  voicesCached: string[];
  voicesMissing: string[];
  offlineReady: boolean;
  espeakNgHindiAvailable: boolean;
  phonemeEngineHindi: 'espeak-ng' | 'built-in-devanagari-g2p';
  activeRequests: number;
  totalSyntheses: number;
  lastBenchmark: TtsBenchmarkResult | null;
  rssMemoryMb: number;
  supportedLanguages: Array<{
    code: string;
    label: string;
    status: 'tested' | 'experimental' | 'planned';
  }>;
}

export interface SynthesizeNativeParams {
  text: string;
  profileId?: string;
  style?: SpeakingStyleKey;
  emotion?: EmotionKey;
  userEmotion?: EmotionKey;
  emotionalDeliveryEnabled?: boolean;
  languagePref?: NativeLanguagePref;
  hinglishSwitching?: boolean;
  speed?: number;
  expressiveness?: number;
  intensity?: number;
  abortSignal?: AbortSignal;
}

export interface SynthesizeNativeResult {
  wav: Buffer;
  sampleRate: number;
  audioDurationMs: number;
  synthMs: number;
  initMs: number;
  rtf: number;
  detectedLang: 'en-GB' | 'en-IN' | 'hi-IN';
  isCodeSwitched: boolean;
  styleUsed: SpeakingStyleKey;
  profileId: string;
  englishBlend: VoiceBlendComponent[];
  hindiBlend: VoiceBlendComponent[];
  phonemeEngine: string;
  effectiveSpeed: number;
  rmsPeak: number;
  segments: number;
}

function getModelBaseDir(): string {
  const override = (process.env.JARVIS_TTS_MODEL_DIR ?? '').trim();
  if (override) return path.resolve(override);
  return path.resolve(process.cwd(), '.data', 'voice-models', 'kokoro');
}

function getVoicesDir(): string {
  return path.join(getModelBaseDir(), 'voices');
}

function getBenchmarkPath(): string {
  return path.join(getModelBaseDir(), 'benchmark.json');
}

function getTransformersCacheDir(): string {
  return path.resolve(
    process.cwd(),
    'node_modules',
    '@huggingface',
    'transformers',
    '.cache',
    'onnx-community',
    'Kokoro-82M-v1.0-ONNX',
  );
}

function getDtype(): TtsQuantization {
  const raw = (process.env.JARVIS_TTS_DTYPE ?? 'q8').trim().toLowerCase();
  if (raw === 'fp32' || raw === 'q4' || raw === 'q8') return raw;
  return 'q8';
}

function getModelFileName(dtype: TtsQuantization): string {
  if (dtype === 'fp32') return 'model.onnx';
  if (dtype === 'q4') return 'model_q4.onnx';
  return 'model_quantized.onnx';
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

/**
 * Encodes Float32 PCM samples (-1..1) into a standard 16-bit mono RIFF/WAVE Buffer.
 */
export function encodeWavMono16(samples: Float32Array, sampleRate = KOKORO_SAMPLE_RATE): Buffer {
  const numSamples = samples.length;
  const dataBytes = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataBytes);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32); // block align
  buffer.writeUInt16LE(16, 34); // bits per sample
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataBytes, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buffer.writeInt16LE(s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), offset);
    offset += 2;
  }
  return buffer;
}

/**
 * Normalizes waveform peak mildly (no clipping, no harsh brickwalling) and
 * trims excess leading/trailing silence.
 */
function trimAndNormalize(
  samples: Float32Array,
  targetPeak = 0.86,
  intensity = 1.0,
): { audio: Float32Array; rmsPeak: number } {
  const threshold = 0.004;
  const pad = Math.floor(KOKORO_SAMPLE_RATE * 0.04); // 40 ms edge pad
  let start = 0;
  let end = samples.length - 1;

  while (start < end && Math.abs(samples[start]) < threshold) start++;
  while (end > start && Math.abs(samples[end]) < threshold) end--;

  start = Math.max(0, start - pad);
  end = Math.min(samples.length - 1, end + pad);

  const sliced = samples.slice(start, end + 1);
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < sliced.length; i++) {
    const abs = Math.abs(sliced[i]);
    if (abs > peak) peak = abs;
    sumSq += sliced[i] * sliced[i];
  }

  const desiredPeak = clamp(targetPeak * clamp(intensity, 0.72, 1.15), 0.55, 0.94);
  if (peak > 0.001) {
    const gain = Math.min(3.5, desiredPeak / peak);
    for (let i = 0; i < sliced.length; i++) {
      sliced[i] = Math.max(-0.98, Math.min(0.98, sliced[i] * gain));
    }
  }

  const rms = sliced.length > 0 ? Math.sqrt(sumSq / sliced.length) : 0;
  return { audio: sliced, rmsPeak: Number(rms.toFixed(4)) };
}

function concatenateWithPauses(chunks: Float32Array[], pauseMs: number): Float32Array {
  if (chunks.length === 0) return new Float32Array(0);
  if (chunks.length === 1) return chunks[0];

  const pauseSamples = Math.max(0, Math.round((pauseMs / 1000) * KOKORO_SAMPLE_RATE));
  const totalLen =
    chunks.reduce((acc, c) => acc + c.length, 0) + pauseSamples * (chunks.length - 1);
  const out = new Float32Array(totalLen);

  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    // Short 8ms fade in/out to prevent clicks between code-switched runs
    const fade = Math.min(Math.floor(KOKORO_SAMPLE_RATE * 0.008), Math.floor(chunk.length / 4));
    for (let j = 0; j < chunk.length; j++) {
      let s = chunk[j];
      if (fade > 0 && j < fade) s *= j / fade;
      else if (fade > 0 && j >= chunk.length - fade) s *= (chunk.length - 1 - j) / fade;
      out[offset + j] = s;
    }
    offset += chunk.length;
    if (i < chunks.length - 1) offset += pauseSamples;
  }
  return out;
}

class LocalJarvisTtsEngine {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private tts: any | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private TensorCtor: any | null = null;
  private phonemizeFn: ((text: string, lang?: string) => Promise<string[]>) | null = null;
  private voiceCache = new Map<string, Float32Array>();
  private loadPromise: Promise<number> | null = null;
  private installPromise: Promise<LocalTtsStatus> | null = null;

  private dtype: TtsQuantization = getDtype();
  private loading = false;
  private installing = false;
  private installProgress = 0;
  private installStage: string | null = null;
  private lastError: string | null = null;
  private activeRequests = 0;
  private totalSyntheses = 0;
  private lastBenchmark: TtsBenchmarkResult | null = null;
  private espeakNgHindiChecked = false;
  private espeakNgHindiAvailable = false;
  private gpuCheckCache: { detected: boolean; note: string } | null = null;

  constructor() {
    this.loadSavedBenchmark();
  }

  private loadSavedBenchmark(): void {
    try {
      const p = getBenchmarkPath();
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as TtsBenchmarkResult;
        if (parsed && typeof parsed.englishSynthMs === 'number') {
          this.lastBenchmark = parsed;
        }
      }
    } catch {
      // Ignore corrupt cache
    }
  }

  private async saveBenchmark(result: TtsBenchmarkResult): Promise<void> {
    this.lastBenchmark = result;
    try {
      await fsp.mkdir(getModelBaseDir(), { recursive: true });
      await fsp.writeFile(getBenchmarkPath(), JSON.stringify(result, null, 2), 'utf8');
    } catch {
      // Best effort
    }
  }

  private async checkGpuAvailability(): Promise<{ detected: boolean; note: string }> {
    if (this.gpuCheckCache) return this.gpuCheckCache;
    if (process.platform === 'win32') {
      this.gpuCheckCache = {
        detected: false,
        note: 'Windows host: onnxruntime-node runs CPU by default; DirectML/CUDA acceleration requires installing onnxruntime-node-dml or CUDA runtime.',
      };
      return this.gpuCheckCache;
    }
    try {
      const { stdout } = await execFileAsync('nvidia-smi', ['--query-gpu=name', '--format=csv,noheader'], {
        timeout: 2000,
      });
      const gpuName = stdout.trim().split('\n')[0];
      if (gpuName) {
        this.gpuCheckCache = {
          detected: true,
          note: `GPU detected (${gpuName}). Node kokoro-js currently uses CPU ONNX Runtime; GPU execution requires CUDA provider.`,
        };
        return this.gpuCheckCache;
      }
    } catch {
      // No NVIDIA GPU available in this host/container
    }
    this.gpuCheckCache = {
      detected: false,
      note: 'CPU mode active (no CUDA GPU detected in this environment). On Windows 11 with RTX 3050, AVX2 CPU runs significantly faster.',
    };
    return this.gpuCheckCache;
  }

  private async checkEspeakNgHindi(): Promise<boolean> {
    if (this.espeakNgHindiChecked) return this.espeakNgHindiAvailable;
    this.espeakNgHindiChecked = true;
    try {
      const { stdout } = await execFileAsync('espeak-ng', ['--voices=hi'], { timeout: 2000 });
      this.espeakNgHindiAvailable = /hi\b/i.test(stdout);
    } catch {
      this.espeakNgHindiAvailable = false;
    }
    return this.espeakNgHindiAvailable;
  }

  private async inspectDiskCache(): Promise<{
    modelInstalled: boolean;
    modelCacheBytes: number;
    voicesCached: string[];
    voicesMissing: string[];
  }> {
    let modelCacheBytes = 0;
    let modelInstalled = false;
    const expectedOnnx = getModelFileName(this.dtype);

    const scanDir = async (dir: string) => {
      try {
        const entries = await fsp.readdir(dir, { withFileTypes: true });
        for (const e of entries) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) {
            await scanDir(full);
          } else {
            const st = await fsp.stat(full);
            modelCacheBytes += st.size;
            if (e.name === expectedOnnx && st.size > 10_000_000) {
              modelInstalled = true;
            }
          }
        }
      } catch {
        // Directory may not exist yet
      }
    };

    await scanDir(getTransformersCacheDir());
    await scanDir(getVoicesDir());

    const voicesCached: string[] = [];
    const voicesMissing: string[] = [];
    for (const v of REQUIRED_JARVIS_VOICES) {
      const localBin = path.join(getVoicesDir(), `${v}.bin`);
      const pkgBin = path.resolve(process.cwd(), 'node_modules', 'kokoro-js', 'voices', `${v}.bin`);
      if (fs.existsSync(localBin) || fs.existsSync(pkgBin)) {
        voicesCached.push(v);
      } else {
        voicesMissing.push(v);
      }
    }

    return { modelInstalled, modelCacheBytes, voicesCached, voicesMissing };
  }

  async getStatus(): Promise<LocalTtsStatus> {
    const [disk, gpu, hasEspeakHi] = await Promise.all([
      this.inspectDiskCache(),
      this.checkGpuAvailability(),
      this.checkEspeakNgHindi(),
    ]);
    const rssMemoryMb = Math.round(process.memoryUsage().rss / (1024 * 1024));

    return {
      engine: 'kokoro-onnx',
      engineLabel: 'Kokoro-82M ONNX (Local Neural TTS)',
      license: 'Apache 2.0',
      modelId: KOKORO_MODEL_ID,
      dtype: this.dtype,
      device: 'cpu',
      gpuDetected: gpu.detected,
      gpuNote: gpu.note,
      platform: `${os.platform()}/${os.arch()}`,
      installed: disk.modelInstalled,
      loaded: Boolean(this.tts),
      loading: this.loading,
      installing: this.installing,
      installProgress: this.installProgress,
      installStage: this.installStage,
      lastError: this.lastError,
      modelDir: getModelBaseDir(),
      modelCacheBytes: disk.modelCacheBytes,
      voicesCached: disk.voicesCached,
      voicesMissing: disk.voicesMissing,
      offlineReady: disk.modelInstalled && disk.voicesMissing.length === 0,
      espeakNgHindiAvailable: hasEspeakHi,
      phonemeEngineHindi: hasEspeakHi ? 'espeak-ng' : 'built-in-devanagari-g2p',
      activeRequests: this.activeRequests,
      totalSyntheses: this.totalSyntheses,
      lastBenchmark: this.lastBenchmark,
      rssMemoryMb,
      supportedLanguages: [
        { code: 'en-GB', label: 'British English', status: 'tested' },
        { code: 'en-IN', label: 'Indian English (uses UK/blend phonology)', status: 'experimental' },
        { code: 'hi-IN', label: 'Hindi (Devanagari + hm_omega/hm_psi)', status: 'experimental' },
        { code: 'as-IN', label: 'Assamese', status: 'planned' },
      ],
    };
  }

  /**
   * Ensures a voice `.bin` embedding is cached locally under .data/voice-models/kokoro/voices/
   * (copies from node_modules if bundled, otherwise downloads once from Hugging Face).
   */
  private async ensureVoiceBin(voiceId: string): Promise<Float32Array> {
    const cached = this.voiceCache.get(voiceId);
    if (cached) return cached;

    const voicesDir = getVoicesDir();
    await fsp.mkdir(voicesDir, { recursive: true });
    const localPath = path.join(voicesDir, `${voiceId}.bin`);
    const pkgPath = path.resolve(process.cwd(), 'node_modules', 'kokoro-js', 'voices', `${voiceId}.bin`);

    let buf: Buffer | null = null;
    if (fs.existsSync(localPath)) {
      const st = await fsp.stat(localPath);
      if (st.size === VOICE_BIN_EXPECTED_BYTES) {
        buf = await fsp.readFile(localPath);
      }
    }

    if (!buf && fs.existsSync(pkgPath)) {
      const st = await fsp.stat(pkgPath);
      if (st.size === VOICE_BIN_EXPECTED_BYTES) {
        buf = await fsp.readFile(pkgPath);
        await fsp.writeFile(localPath, buf);
      }
    }

    if (!buf) {
      const url = `${HF_VOICES_BASE}/${encodeURIComponent(voiceId)}.bin`;
      const res = await fetch(url);
      if (!res.ok) {
        throw new Error(`Failed to download voice embedding "${voiceId}" (HTTP ${res.status}).`);
      }
      const arr = await res.arrayBuffer();
      if (arr.byteLength !== VOICE_BIN_EXPECTED_BYTES) {
        throw new Error(
          `Unexpected voice embedding size for "${voiceId}" (${arr.byteLength} bytes, expected ${VOICE_BIN_EXPECTED_BYTES}).`,
        );
      }
      buf = Buffer.from(arr);
      await fsp.writeFile(localPath, buf);
    }

    // Copy into aligned ArrayBuffer for Float32Array safety
    const aligned = new ArrayBuffer(buf.byteLength);
    new Uint8Array(aligned).set(buf);
    const floatArr = new Float32Array(aligned);
    this.voiceCache.set(voiceId, floatArr);
    return floatArr;
  }

  /**
   * Computes a normalized blended style vector slice [256] for the current token length.
   */
  private async computeBlendedStyle(
    blend: VoiceBlendComponent[],
    tokenLen: number,
  ): Promise<Float32Array> {
    const row = Math.min(Math.max(tokenLen - 2, 0), VOICE_EMBEDDING_ROWS - 1);
    const offset = row * VOICE_EMBEDDING_DIM;
    const out = new Float32Array(VOICE_EMBEDDING_DIM);

    let totalWeight = 0;
    for (const part of blend) {
      if (part.weight <= 0) continue;
      const vec = await this.ensureVoiceBin(part.voiceId);
      for (let i = 0; i < VOICE_EMBEDDING_DIM; i++) {
        out[i] += vec[offset + i] * part.weight;
      }
      totalWeight += part.weight;
    }

    if (totalWeight > 0 && Math.abs(totalWeight - 1) > 0.001) {
      for (let i = 0; i < VOICE_EMBEDDING_DIM; i++) {
        out[i] /= totalWeight;
      }
    }
    return out;
  }

  /**
   * Loads the Kokoro-82M ONNX model once into memory as a reusable singleton.
   */
  async ensureLoaded(): Promise<number> {
    if (this.tts && this.TensorCtor && this.phonemizeFn) return 0;
    if (this.loadPromise) return this.loadPromise;

    this.loading = true;
    this.lastError = null;
    const started = performance.now();

    this.loadPromise = (async () => {
      try {
        const [{ KokoroTTS }, transformers, phonemizer] = await Promise.all([
          import('kokoro-js'),
          import('@huggingface/transformers'),
          import('phonemizer'),
        ]);
        this.TensorCtor = transformers.Tensor;
        this.phonemizeFn = phonemizer.phonemize as (text: string, lang?: string) => Promise<string[]>;

        this.tts = await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
          dtype: this.dtype,
          device: 'cpu',
          progress_callback: (info: { progress?: number; status?: string; file?: string }) => {
            if (typeof info?.progress === 'number') {
              this.installProgress = Math.round(info.progress);
            }
            if (info?.file) {
              this.installStage = `${info.status ?? 'loading'} ${info.file}`;
            }
          },
        });
        const elapsed = Math.round(performance.now() - started);
        this.installStage = null;
        return elapsed;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'Failed to load Kokoro-82M ONNX model.';
        throw err;
      } finally {
        this.loading = false;
        this.loadPromise = null;
      }
    })();

    return this.loadPromise;
  }

  /**
   * Explicitly installs/caches the ONNX model and ALL required voice embeddings
   * (including Hindi hm_omega and hm_psi) for 100% offline local operation.
   */
  async installModel(): Promise<LocalTtsStatus> {
    if (this.installPromise) return this.installPromise;

    this.installing = true;
    this.installProgress = 0;
    this.installStage = 'Preparing local voice directory…';
    this.lastError = null;

    this.installPromise = (async () => {
      try {
        await fsp.mkdir(getVoicesDir(), { recursive: true });
        this.installStage = 'Loading Kokoro-82M ONNX weights…';
        await this.ensureLoaded();

        for (let i = 0; i < REQUIRED_JARVIS_VOICES.length; i++) {
          const voiceId = REQUIRED_JARVIS_VOICES[i];
          this.installStage = `Caching voice vector ${voiceId} (${i + 1}/${REQUIRED_JARVIS_VOICES.length})`;
          this.installProgress = Math.round(50 + ((i + 1) / REQUIRED_JARVIS_VOICES.length) * 50);
          await this.ensureVoiceBin(voiceId);
        }

        this.installProgress = 100;
        this.installStage = null;
        return await this.getStatus();
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : 'Model installation failed.';
        throw err;
      } finally {
        this.installing = false;
        this.installPromise = null;
      }
    })();

    return this.installPromise;
  }

  unload(): void {
    this.tts = null;
    this.voiceCache.clear();
    this.installStage = null;
  }

  async deleteModelCache(): Promise<LocalTtsStatus> {
    this.unload();
    const targets = [getTransformersCacheDir(), getVoicesDir(), getBenchmarkPath()];
    for (const target of targets) {
      try {
        await fsp.rm(target, { recursive: true, force: true });
      } catch {
        // Ignore missing paths
      }
    }
    this.lastBenchmark = null;
    return this.getStatus();
  }

  private async phonemizeEnglish(text: string): Promise<string> {
    if (!this.phonemizeFn) {
      throw new Error('Phonemizer not initialized.');
    }
    const punctRe = /(\s*[;:,.!?—…"()“”]+\s*)+/g;
    const parts: Array<{ isPunct: boolean; text: string }> = [];
    let last = 0;
    for (const m of text.matchAll(punctRe)) {
      const idx = m.index ?? 0;
      if (idx > last) parts.push({ isPunct: false, text: text.slice(last, idx) });
      parts.push({ isPunct: true, text: m[0] });
      last = idx + m[0].length;
    }
    if (last < text.length) parts.push({ isPunct: false, text: text.slice(last) });

    const rendered = await Promise.all(
      parts.map(async (p) => {
        if (p.isPunct) return p.text;
        const result = await this.phonemizeFn!(p.text, 'en');
        return result.join(' ');
      }),
    );

    return sanitizeKokoroPhonemes(
      rendered
        .join('')
        .replace(/kəkˈɔːɹəʊ/g, 'kˈəʊkəɹəʊ')
        .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, ' ')
        .replace(/ z(?=[;:,.!?—…"()“” ]|$)/g, 'z'),
    );
  }

  private async phonemizeHindi(text: string): Promise<{ phonemes: string; engine: string }> {
    const hasEspeak = await this.checkEspeakNgHindi();
    if (hasEspeak) {
      try {
        const { stdout } = await execFileAsync('espeak-ng', ['-v', 'hi', '--ipa=3', '-q', text], {
          timeout: 4000,
        });
        const clean = sanitizeKokoroPhonemes(stdout.replace(/_/g, ' '));
        if (clean.length > 0) {
          return { phonemes: clean, engine: 'espeak-ng' };
        }
      } catch {
        // Fallback to built-in Devanagari G2P
      }
    }
    const g2p = sanitizeKokoroPhonemes(devanagariToIpa(text));
    return { phonemes: g2p, engine: 'built-in-devanagari-g2p' };
  }

  private async renderSegment(params: {
    phonemes: string;
    blend: VoiceBlendComponent[];
    speed: number;
    abortSignal?: AbortSignal;
  }): Promise<Float32Array> {
    if (params.abortSignal?.aborted) {
      throw new DOMException('Speech synthesis aborted.', 'AbortError');
    }
    if (!params.phonemes.trim()) return new Float32Array(0);

    const { input_ids } = this.tts.tokenizer(params.phonemes, { truncation: true });
    const tokenLen = Number(input_ids.dims.at(-1) ?? 0);
    if (tokenLen <= 2) return new Float32Array(0);

    const styleSlice = await this.computeBlendedStyle(params.blend, tokenLen);
    if (params.abortSignal?.aborted) {
      throw new DOMException('Speech synthesis aborted.', 'AbortError');
    }

    const inputs = {
      input_ids,
      style: new this.TensorCtor('float32', styleSlice, [1, VOICE_EMBEDDING_DIM]),
      speed: new this.TensorCtor('float32', [clamp(params.speed, 0.72, 1.65)], [1]),
    };

    const output = await this.tts.model(inputs);
    if (params.abortSignal?.aborted) {
      throw new DOMException('Speech synthesis aborted.', 'AbortError');
    }

    const data = output.waveform?.data as Float32Array | undefined;
    if (!data || data.length === 0) {
      throw new Error('Kokoro-82M returned empty waveform data.');
    }
    return new Float32Array(data);
  }

  async synthesizeSpeech(params: SynthesizeNativeParams): Promise<SynthesizeNativeResult> {
    const rawText = params.text.trim();
    if (!rawText) {
      throw new Error('Text to synthesize is required.');
    }
    if (rawText.length > MAX_NATIVE_TTS_LENGTH) {
      throw new Error(`Text exceeds maximum length (${MAX_NATIVE_TTS_LENGTH} chars).`);
    }
    if (params.abortSignal?.aborted) {
      throw new DOMException('Speech synthesis aborted.', 'AbortError');
    }

    const profile = getNativeVoiceProfile(params.profileId ?? DEFAULT_NATIVE_VOICE_PROFILE_ID);
    const style = resolveSpeakingStyleFromEmotion({
      jarvisResponseIntention: params.emotion ?? 'neutral',
      userEmotionalContext: params.userEmotion,
      explicitStyle: params.style,
      emotionalDeliveryEnabled: params.emotionalDeliveryEnabled ?? true,
    });

    const userSpeed = typeof params.speed === 'number' ? clamp(params.speed, 0.72, 1.65) : 1.15;
    const expressiveness =
      typeof params.expressiveness === 'number' ? clamp(params.expressiveness, 0, 1) : 0.65;
    const userIntensity =
      typeof params.intensity === 'number' ? clamp(params.intensity, 0.75, 1.2) : 1.0;

    // Blend user pace × profile cadence × expressive style speed (subtle scale by expressiveness)
    const styleSpeedDelta = (style.speedMultiplier - 1.0) * (0.5 + 0.5 * expressiveness);
    const effectiveSpeed = clamp(userSpeed * profile.baseSpeed * (1 + styleSpeedDelta), 0.76, 1.6);

    const detected = detectSpokenLanguage(
      rawText,
      params.languagePref ?? 'auto',
      params.hinglishSwitching !== false,
    );

    const cleanedText = prepareTextForSpeech(rawText, style);
    const rawSegments =
      params.hinglishSwitching === false
        ? [
            {
              lang: detected.code === 'hi-IN' && /[\u0900-\u097F]/.test(cleanedText) ? 'hi' : 'en-gb',
              text: cleanedText,
            } as const,
          ]
        : splitCodeSwitchedSegments(cleanedText);

    const englishBlend = resolveStyleBlend(profile, false, style, expressiveness);
    const hindiBlend = resolveStyleBlend(profile, true, style, expressiveness);

    const initMs = await this.ensureLoaded();
    if (params.abortSignal?.aborted) {
      throw new DOMException('Speech synthesis aborted.', 'AbortError');
    }

    this.activeRequests++;
    const synthStart = performance.now();
    const phonemeEngines = new Set<string>();
    const waveChunks: Float32Array[] = [];

    try {
      for (const seg of rawSegments) {
        if (params.abortSignal?.aborted) {
          throw new DOMException('Speech synthesis aborted.', 'AbortError');
        }
        if (seg.lang === 'hi') {
          const { phonemes, engine } = await this.phonemizeHindi(seg.text);
          phonemeEngines.add(engine);
          const audio = await this.renderSegment({
            phonemes,
            blend: hindiBlend,
            speed: effectiveSpeed,
            abortSignal: params.abortSignal,
          });
          if (audio.length > 0) waveChunks.push(audio);
        } else {
          const phonemes = await this.phonemizeEnglish(seg.text);
          phonemeEngines.add('espeak-wasm-en');
          const audio = await this.renderSegment({
            phonemes,
            blend: englishBlend,
            speed: effectiveSpeed,
            abortSignal: params.abortSignal,
          });
          if (audio.length > 0) waveChunks.push(audio);
        }
      }

      const pauseMs = Math.round(80 * style.pauseScale);
      const merged = concatenateWithPauses(waveChunks, pauseMs);
      if (merged.length === 0) {
        throw new Error('Synthesis produced no playable audio samples.');
      }

      const { audio, rmsPeak } = trimAndNormalize(
        merged,
        0.86,
        userIntensity * style.intensity,
      );
      const wav = encodeWavMono16(audio, KOKORO_SAMPLE_RATE);
      const synthMs = Math.round(performance.now() - synthStart);
      const audioDurationMs = Math.round((audio.length / KOKORO_SAMPLE_RATE) * 1000);
      const rtf = audioDurationMs > 0 ? Number((synthMs / audioDurationMs).toFixed(2)) : 0;

      this.totalSyntheses++;
      this.lastError = null;

      return {
        wav,
        sampleRate: KOKORO_SAMPLE_RATE,
        audioDurationMs,
        synthMs,
        initMs,
        rtf,
        detectedLang:
          detected.code === 'en-GB' || detected.code === 'en-IN' || detected.code === 'hi-IN'
            ? detected.code
            : 'hi-IN',
        isCodeSwitched: rawSegments.length > 1 || detected.isCodeSwitched,
        styleUsed: style.key,
        profileId: profile.id,
        englishBlend,
        hindiBlend,
        phonemeEngine: Array.from(phonemeEngines).join('+'),
        effectiveSpeed: Number(effectiveSpeed.toFixed(3)),
        rmsPeak,
        segments: rawSegments.length,
      };
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        this.lastError = err instanceof Error ? err.message : 'Local TTS synthesis failed.';
      }
      throw err;
    } finally {
      this.activeRequests = Math.max(0, this.activeRequests - 1);
    }
  }

  /**
   * Runs a real synthesis benchmark on English, Hindi, and Hinglish sentences.
   */
  async runBenchmark(): Promise<TtsBenchmarkResult> {
    const initMs = await this.ensureLoaded();
    const en = await this.synthesizeSpeech({
      text: 'All local systems are online. Ready to assist with your architecture review.',
      style: 'confident',
      languagePref: 'en-GB',
    });
    const hi = await this.synthesizeSpeech({
      text: 'नमस्ते, मैं जार्विस हूँ। सभी लोकल सिस्टम तैयार हैं।',
      style: 'calm',
      languagePref: 'hi-IN',
    });
    const hinglish = await this.synthesizeSpeech({
      text: 'आज हम TypeScript API और SQLite performance चेक करेंगे।',
      style: 'analytical',
      languagePref: 'auto',
      hinglishSwitching: true,
    });

    const result: TtsBenchmarkResult = {
      measuredAtIso: new Date().toISOString(),
      dtype: this.dtype,
      device: 'cpu',
      modelInitMs: initMs,
      englishSynthMs: en.synthMs,
      englishDurationMs: en.audioDurationMs,
      englishRtf: en.rtf,
      hindiSynthMs: hi.synthMs,
      hindiDurationMs: hi.audioDurationMs,
      hindiRtf: hi.rtf,
      hinglishSynthMs: hinglish.synthMs,
      hinglishDurationMs: hinglish.audioDurationMs,
      hinglishRtf: hinglish.rtf,
      rssMemoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    };

    await this.saveBenchmark(result);
    return result;
  }
}

export const localTtsEngine = new LocalJarvisTtsEngine();
