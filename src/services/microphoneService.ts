import type { MicPermissionState } from '../types/jarvis';
import {
  classifyVoiceError,
  computeAudioRms,
  computeNormalizedAudioLevel,
  downsampleFloat32,
  float32ToPcm16Base64,
} from './voiceEngine';

export interface MicDeviceInfo {
  deviceId: string;
  label: string;
}

export interface MicStreamCallbacks {
  onLevel?: (level: number, rms: number) => void;
  onPcm16kChunk?: (base64Pcm: string, rms: number) => void;
  onError?: (message: string, code: string) => void;
}

/**
 * Manages real browser microphone access via navigator.mediaDevices.getUserMedia.
 * Guarantees:
 * - Explicit user-initiated permission requests
 * - Single active MediaStream (duplicate-stream guard)
 * - Immediate hard track.stop() kill switch on disable/unmount
 * - Zero permanent storage or hidden recording of raw audio
 */
export class MicrophoneService {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private levelTimer: number | null = null;
  private sensitivity = 0.65;
  private isStarting = false;
  private activeDeviceId = '';

  isSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
    );
  }

  get isActive(): boolean {
    return Boolean(this.stream && this.stream.getAudioTracks().some((t) => t.readyState === 'live'));
  }

  setSensitivity(value: number) {
    this.sensitivity = Math.min(1, Math.max(0.2, value));
  }

  async checkPermissionStatus(): Promise<MicPermissionState> {
    if (!this.isSupported()) return 'unsupported';
    try {
      if (navigator.permissions?.query) {
        const result = await navigator.permissions.query({
          name: 'microphone' as PermissionName,
        });
        if (result.state === 'granted') return 'granted';
        if (result.state === 'denied') return 'denied';
        return 'prompt';
      }
    } catch {
      // Permissions API doesn't support 'microphone' in all browsers
    }
    return 'unknown';
  }

  async listInputDevices(): Promise<MicDeviceInfo[]> {
    if (!this.isSupported() || !navigator.mediaDevices.enumerateDevices) {
      return [];
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Microphone ${idx + 1}`,
        }));
    } catch {
      return [];
    }
  }

  async start(options: {
    deviceId?: string;
    sensitivity?: number;
    capturePcm16k?: boolean;
    callbacks?: MicStreamCallbacks;
  }): Promise<{ ok: boolean; error?: string; code?: string }> {
    if (!this.isSupported()) {
      return {
        ok: false,
        code: 'MIC_UNSUPPORTED',
        error: 'Microphone capture is not supported in this browser.',
      };
    }

    if (this.isStarting) {
      return { ok: false, code: 'MIC_STARTING', error: 'Microphone is already starting.' };
    }

    // Duplicate-stream guard: always close any previous stream before opening a new one
    if (this.stream) {
      this.stop();
    }

    this.isStarting = true;
    this.sensitivity = options.sensitivity ?? this.sensitivity;

    try {
      const constraints: MediaStreamConstraints = {
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          ...(options.deviceId ? { deviceId: { exact: options.deviceId } } : {}),
        },
        video: false,
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.stream = stream;
      this.activeDeviceId = options.deviceId ?? '';

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      this.audioCtx = ctx;

      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      const source = ctx.createMediaStreamSource(stream);
      this.sourceNode = source;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.65;
      source.connect(analyser);
      this.analyser = analyser;

      const timeData = new Float32Array(analyser.fftSize);
      this.levelTimer = window.setInterval(() => {
        if (!this.analyser) return;
        this.analyser.getFloatTimeDomainData(timeData);
        const rms = computeAudioRms(timeData);
        const level = computeNormalizedAudioLevel(rms, this.sensitivity);
        options.callbacks?.onLevel?.(level, rms);
      }, 45);

      if (options.capturePcm16k && options.callbacks?.onPcm16kChunk) {
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        this.processor = processor;
        const onChunk = options.callbacks.onPcm16kChunk;
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;

        processor.onaudioprocess = (ev) => {
          if (!this.stream) return;
          const channel = ev.inputBuffer.getChannelData(0);
          const rms = computeAudioRms(channel);
          const resampled = downsampleFloat32(channel, ctx.sampleRate, 16000);
          const base64 = float32ToPcm16Base64(resampled);
          onChunk(base64, rms);
        };

        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(ctx.destination);
      }

      // Listen for hardware disconnect / OS mute ending the track
      for (const track of stream.getAudioTracks()) {
        track.addEventListener('ended', () => {
          if (this.stream === stream) {
            this.stop();
            options.callbacks?.onError?.('Microphone disconnected.', 'MIC_DISCONNECTED');
          }
        });
      }

      return { ok: true };
    } catch (err) {
      this.stop();
      const classified = classifyVoiceError(err);
      return { ok: false, code: classified.code, error: classified.message };
    } finally {
      this.isStarting = false;
    }
  }

  getActiveDeviceId(): string {
    return this.activeDeviceId;
  }

  getActiveStream(): MediaStream | null {
    return this.stream;
  }

  /** Immediately halts all audio tracks, removes analyzers, and closes AudioContext. */
  stop(): void {
    if (this.levelTimer !== null) {
      window.clearInterval(this.levelTimer);
      this.levelTimer = null;
    }
    if (this.processor) {
      try {
        this.processor.onaudioprocess = null;
        this.processor.disconnect();
      } catch {
        // Ignore cleanup errors
      }
      this.processor = null;
    }
    if (this.analyser) {
      try {
        this.analyser.disconnect();
      } catch {
        // Ignore
      }
      this.analyser = null;
    }
    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignore
      }
      this.sourceNode = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
      this.stream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.activeDeviceId = '';
  }
}

export const microphoneService = new MicrophoneService();
