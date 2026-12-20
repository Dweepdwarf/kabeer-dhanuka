import type { ISpeechRecognitionService, SpeechRecognitionCallbacks } from './contracts';
import { detectWakeWord } from './voiceEngine';

type WakeOptions = { lang?: string; onInterim?: (text: string) => void; onError?: (error: string) => void };
type Frame = { bytes: Uint8Array; rms: number };

/** Uses the microphone stream already opened by MicrophoneService. */
export class LocalSpeechRecognitionService implements ISpeechRecognitionService {
  private mode: 'wake' | 'command' | null = null;
  private wake?: { keyword: string; detected: (command: string) => void; options?: WakeOptions };
  private command?: SpeechRecognitionCallbacks;
  private lang = 'auto';
  private frames: Frame[] = [];
  private preRoll: Frame[] = [];
  private speechFrames = 0;
  private silentFrames = 0;
  private busy = false;
  private generation = 0;
  private request: AbortController | null = null;

  isSupported() { return true; }

  startWakeWordListener(keyword: string, detected: (command: string) => void, options?: WakeOptions) {
    this.stop();
    this.mode = 'wake';
    this.wake = { keyword, detected, options };
    this.lang = options?.lang ?? 'auto';
  }

  startCommandCapture(callbacks: SpeechRecognitionCallbacks, options?: { lang?: string }) {
    this.stop();
    this.mode = 'command';
    this.command = callbacks;
    this.lang = options?.lang ?? 'auto';
  }

  push(base64: string, rms: number) {
    if (!this.mode || this.busy) return;
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const frame = { bytes, rms };
    // Each microphone frame is roughly 85 ms. Retain a little audio before speech.
    const voiced = rms >= 0.009;
    if (!this.frames.length) {
      if (!voiced) {
        this.preRoll.push(frame);
        if (this.preRoll.length > 3) this.preRoll.shift();
        return;
      }
      this.frames = [...this.preRoll];
      this.preRoll = [];
    }
    this.frames.push(frame);
    if (voiced) { this.speechFrames++; this.silentFrames = 0; }
    else this.silentFrames++;
    const silenceLimit = this.mode === 'wake' ? 5 : 7;
    if (this.silentFrames >= silenceLimit || this.frames.length >= 150) {
      const frames = this.frames;
      const enoughSpeech = this.speechFrames >= 2;
      this.frames = [];
      this.speechFrames = 0;
      this.silentFrames = 0;
      if (enoughSpeech) void this.transcribe(frames);
    }
  }

  private async transcribe(frames: Frame[]) {
    const generation = this.generation;
    const mode = this.mode;
    this.busy = true;
    const controller = new AbortController();
    this.request = controller;
    try {
      const audio = new Uint8Array(frames.reduce((n, f) => n + f.bytes.length, 0));
      let offset = 0;
      for (const frame of frames) { audio.set(frame.bytes, offset); offset += frame.bytes.length; }
      const response = await fetch('/api/voice/transcribe?lang=' + encodeURIComponent(this.lang), {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' },
        body: audio, signal: controller.signal,
      });
      if (!response.ok) throw new Error('Local speech recognition failed.');
      const { text } = await response.json() as { text: string };
      if (generation !== this.generation || !text?.trim()) return;
      this.busy = false;
      if (mode === 'wake' && this.wake) {
        this.wake.options?.onInterim?.(text);
        const match = detectWakeWord(text, this.wake.keyword);
        if (match.detected) {
          const detected = this.wake.detected;
          this.stop();
          detected(match.trailingCommand);
        }
      } else if (mode === 'command' && this.command) {
        const callbacks = this.command;
        this.stop();
        callbacks.onInterim?.(text);
        callbacks.onFinal(text);
      }
    } catch (error) {
      if (generation !== this.generation || controller.signal.aborted) return;
      const message = error instanceof Error ? error.message : 'Local speech recognition failed.';
      if (mode === 'wake') this.wake?.options?.onError?.(message);
      else this.command?.onError?.(message);
    } finally {
      if (generation === this.generation) { this.busy = false; this.request = null; }
    }
  }

  stop() {
    this.generation++;
    this.request?.abort();
    this.request = null;
    this.mode = null;
    this.wake = undefined;
    this.command = undefined;
    this.frames = [];
    this.preRoll = [];
    this.speechFrames = this.silentFrames = 0;
    this.busy = false;
  }
}
