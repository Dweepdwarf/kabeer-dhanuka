import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import type { EmotionKey } from '../types/jarvis.ts';
import { splitCodeSwitchedSegments } from './hindiG2p.ts';
import { detectSpokenLanguage } from './voiceEngine.ts';
import {
  DEFAULT_NATIVE_VOICE_PROFILE_ID,
  getNativeVoiceProfile,
  prepareTextForSpeech,
  resolveSpeakingStyleFromEmotion,
  type NativeLanguagePref,
  type SpeakingStyleKey,
} from './voiceProfiles.ts';

const PROJECT_ROOT = process.cwd();
const SCRIPT_PATH = path.join(PROJECT_ROOT, 'scripts', 'jarvis_tts_server.py');
const PIPER_ROOT = path.join(PROJECT_ROOT, '.data', 'voice-models', 'piper');
const VOICES_DIR = path.join(PIPER_ROOT, 'voices');
const BENCHMARK_FILE = path.join(PIPER_ROOT, 'benchmark.json');

export interface PythonTtsBenchmark {
  measuredAtIso: string;
  engine: 'piper-python-onnx';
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
}

export interface PythonTtsStatus {
  engine: 'piper-python-onnx';
  pythonBin: string | null;
  scriptPresent: boolean;
  installed: boolean;
  offlineReady: boolean;
  loaded: boolean;
  installedModels: string[];
  loadedModels: string[];
  modelCacheBytes: number;
  sampleRate: number;
  lastBenchmark: PythonTtsBenchmark | null;
  lastError: string | null;
  totalSyntheses: number;
}

export interface SynthesizePythonParams {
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

export interface SynthesizePythonResult {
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
  modelsUsed: string[];
  phonemeEngine: string;
  effectiveSpeed: number;
  segments: number;
}

interface PendingRequest {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function resolveEnglishModel(profileId: string): string {
  if (profileId === 'jarvis_cinema') return 'en_US-ryan-medium';
  return 'en_GB-alan-medium';
}

function findPythonBinary(): string | null {
  const candidates = [
    path.join(PROJECT_ROOT, '.data', 'py-tts-venv', 'bin', 'python'),
    path.join(PROJECT_ROOT, '.data', 'py-tts-venv', 'Scripts', 'python.exe'),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

class PythonPiperTtsEngine {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private pending = new Map<number, PendingRequest>();
  private nextId = 1;
  private loadedModels: string[] = [];
  private lastError: string | null = null;
  private totalSyntheses = 0;

  private async listInstalledModelsLocal(): Promise<{ models: string[]; bytes: number }> {
    try {
      const entries = await readdir(VOICES_DIR);
      const models: string[] = [];
      let bytes = 0;
      for (const name of entries) {
        const full = path.join(VOICES_DIR, name);
        const st = await stat(full).catch(() => null);
        if (!st?.isFile()) continue;
        bytes += st.size;
        if (name.endsWith('.onnx') && st.size > 1_000_000) {
          const cfg = `${full}.json`;
          if (existsSync(cfg)) models.push(name.replace(/\.onnx$/, ''));
        }
      }
      return { models: models.sort(), bytes };
    } catch {
      return { models: [], bytes: 0 };
    }
  }

  private async readLastBenchmark(): Promise<PythonTtsBenchmark | null> {
    try {
      const raw = await readFile(BENCHMARK_FILE, 'utf8');
      return JSON.parse(raw) as PythonTtsBenchmark;
    } catch {
      return null;
    }
  }

  private ensureWorker(): ChildProcessWithoutNullStreams {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) {
      return this.proc;
    }
    const pythonBin = findPythonBinary();
    if (!pythonBin) {
      throw new Error('Python TTS virtualenv (.data/py-tts-venv) not found.');
    }
    if (!existsSync(SCRIPT_PATH)) {
      throw new Error('Python TTS worker script (scripts/jarvis_tts_server.py) not found.');
    }

    const proc = spawn(pythonBin, [SCRIPT_PATH], {
      cwd: PROJECT_ROOT,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        JARVIS_PIPER_VOICES_DIR: VOICES_DIR,
        PYTHONUNBUFFERED: '1',
      },
    });

    this.proc = proc;
    const rl = readline.createInterface({ input: proc.stdout });
    this.rl = rl;

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed) as Record<string, unknown>;
        const id = typeof msg.id === 'number' ? msg.id : -1;
        const entry = this.pending.get(id);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.pending.delete(id);
        if (Array.isArray(msg.loadedModels)) {
          this.loadedModels = msg.loadedModels.map(String);
        }
        entry.resolve(msg);
      } catch {
        // Ignore stray non-JSON stdout
      }
    });

    proc.stderr.on('data', (chunk) => {
      const txt = chunk.toString('utf8').trim();
      if (txt) this.lastError = txt.slice(0, 300);
    });

    proc.on('exit', () => {
      this.proc = null;
      this.rl?.close();
      this.rl = null;
      this.loadedModels = [];
      for (const [, entry] of this.pending) {
        clearTimeout(entry.timer);
        entry.reject(new Error('Python TTS worker exited.'));
      }
      this.pending.clear();
    });

    return proc;
  }

  private sendCommand(
    payload: Record<string, unknown>,
    timeoutMs = 25000,
    abortSignal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (abortSignal?.aborted) {
      return Promise.reject(new DOMException('Speech synthesis aborted.', 'AbortError'));
    }

    let proc: ChildProcessWithoutNullStreams;
    try {
      proc = this.ensureWorker();
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error('Failed to start Python TTS worker.'));
    }

    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Python TTS request timed out after ${timeoutMs}ms.`));
      }, timeoutMs);

      const onAbort = () => {
        const entry = this.pending.get(id);
        if (entry) {
          clearTimeout(entry.timer);
          this.pending.delete(id);
          entry.reject(new DOMException('Speech synthesis aborted.', 'AbortError'));
        }
      };

      abortSignal?.addEventListener('abort', onAbort, { once: true });

      this.pending.set(id, {
        resolve: (val) => {
          abortSignal?.removeEventListener('abort', onAbort);
          resolve(val);
        },
        reject: (err) => {
          abortSignal?.removeEventListener('abort', onAbort);
          reject(err);
        },
        timer,
      });

      try {
        proc.stdin.write(`${JSON.stringify({ ...payload, id })}\n`);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        abortSignal?.removeEventListener('abort', onAbort);
        reject(err instanceof Error ? err : new Error('Failed writing to Python TTS worker.'));
      }
    });
  }

  async getStatus(): Promise<PythonTtsStatus> {
    const pythonBin = findPythonBinary();
    const scriptPresent = existsSync(SCRIPT_PATH);
    const { models, bytes } = await this.listInstalledModelsLocal();
    const installed = Boolean(pythonBin && scriptPresent && models.length > 0);
    const lastBenchmark = await this.readLastBenchmark();

    return {
      engine: 'piper-python-onnx',
      pythonBin,
      scriptPresent,
      installed,
      offlineReady: installed,
      loaded: this.loadedModels.length > 0 && Boolean(this.proc && !this.proc.killed),
      installedModels: models,
      loadedModels: [...this.loadedModels],
      modelCacheBytes: bytes,
      sampleRate: 22050,
      lastBenchmark,
      lastError: this.lastError,
      totalSyntheses: this.totalSyntheses,
    };
  }

  async ensureLoaded(): Promise<number> {
    const resp = await this.sendCommand({ cmd: 'warmup' }, 30000);
    if (!resp.ok) {
      throw new Error(String(resp.error ?? 'Failed to warm up Python Piper models.'));
    }
    if (Array.isArray(resp.loadedModels)) {
      this.loadedModels = resp.loadedModels.map(String);
    }
    this.lastError = null;
    return Number(resp.initMs ?? 0);
  }

  async unload(): Promise<void> {
    if (!this.proc) {
      this.loadedModels = [];
      return;
    }
    try {
      await this.sendCommand({ cmd: 'unload' }, 5000);
    } catch {
      this.proc.kill('SIGTERM');
    }
    this.loadedModels = [];
  }

  async synthesizeSpeech(params: SynthesizePythonParams): Promise<SynthesizePythonResult> {
    const rawText = params.text.trim();
    if (!rawText) throw new Error('Text to synthesize is required.');

    const profile = getNativeVoiceProfile(params.profileId ?? DEFAULT_NATIVE_VOICE_PROFILE_ID);
    const style = resolveSpeakingStyleFromEmotion({
      jarvisResponseIntention: params.emotion ?? 'neutral',
      userEmotionalContext: params.userEmotion,
      explicitStyle: params.style,
      emotionalDeliveryEnabled: params.emotionalDeliveryEnabled ?? true,
    });

    const userSpeed = typeof params.speed === 'number' ? clamp(params.speed, 0.72, 1.8) : 1.15;
    const expressiveness =
      typeof params.expressiveness === 'number' ? clamp(params.expressiveness, 0, 1) : 0.65;
    const userIntensity =
      typeof params.intensity === 'number' ? clamp(params.intensity, 0.75, 1.2) : 1.0;

    // Combine user pace with a modest style multiplier (profile baseSpeed already tuned for natural fast reading)
    const styleSpeedDelta = (style.speedMultiplier - 1.0) * (0.45 + 0.55 * expressiveness);
    const effectiveSpeed = clamp(userSpeed * (1 + styleSpeedDelta), 0.78, 1.75);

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

    const englishModel = resolveEnglishModel(profile.id);
    const pauseMs = Math.round(62 * style.pauseScale);

    const resp = await this.sendCommand(
      {
        cmd: 'synthesize',
        segments: rawSegments.map((s) => ({
          lang: s.lang === 'hi' ? 'hi' : 'en',
          text: s.text,
        })),
        englishModel,
        hindiModel: 'hi_IN-rohan-medium',
        speed: effectiveSpeed,
        pauseMs,
        volume: clamp(0.95 * userIntensity * style.intensity, 0.4, 1.15),
        noiseScale: 0.58 + style.pitchVariation * 0.14,
        noiseW: 0.70,
      },
      25000,
      params.abortSignal,
    );

    if (!resp.ok || typeof resp.wavBase64 !== 'string') {
      const msg = String(resp.error ?? 'Python Piper TTS synthesis failed.');
      this.lastError = msg;
      throw new Error(msg);
    }

    const wav = Buffer.from(resp.wavBase64, 'base64');
    const modelsUsed = Array.isArray(resp.modelsUsed) ? resp.modelsUsed.map(String) : [englishModel];
    this.totalSyntheses++;
    this.lastError = null;

    return {
      wav,
      sampleRate: Number(resp.sampleRate ?? 22050),
      audioDurationMs: Number(resp.durationMs ?? 0),
      synthMs: Number(resp.synthMs ?? 0),
      initMs: Number(resp.initMs ?? 0),
      rtf: Number(resp.rtf ?? 0),
      detectedLang:
        detected.code === 'en-GB' || detected.code === 'en-IN' || detected.code === 'hi-IN'
          ? detected.code
          : 'hi-IN',
      isCodeSwitched: rawSegments.length > 1 || detected.isCodeSwitched,
      styleUsed: style.key,
      profileId: profile.id,
      modelsUsed,
      phonemeEngine: `piper-python (${modelsUsed.join('+')})`,
      effectiveSpeed: Number(effectiveSpeed.toFixed(3)),
      segments: Number(resp.segments ?? rawSegments.length),
    };
  }

  async runBenchmark(): Promise<PythonTtsBenchmark> {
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

    const result: PythonTtsBenchmark = {
      measuredAtIso: new Date().toISOString(),
      engine: 'piper-python-onnx',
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
    };

    await mkdir(PIPER_ROOT, { recursive: true });
    await writeFile(BENCHMARK_FILE, JSON.stringify(result, null, 2), 'utf8');
    return result;
  }
}

export const pythonTtsEngine = new PythonPiperTtsEngine();
