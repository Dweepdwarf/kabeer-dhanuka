/**
 * Camera as a capability of JARVIS Core (not a separate assistant).
 *
 * Flow for a spoken/typed visual question:
 *   user -> App (intent) -> observeForJarvis() -> real webcam frame
 *        -> /api/vision/analyze (server -> Central Neural Request Manager -> vision model)
 *        -> observation text -> JARVIS Core chat turn (primary brain) -> JARVIS's normal voice.
 *
 * Every function reports what REALLY happened; nothing claims success without verifying it.
 */
import { visionOrchestrator } from './VisionOrchestrator';

export type CameraStartResult = { ok: true; alreadyOn: boolean } | { ok: false; reply: string };
export type ObserveResult =
  | { ok: true; observation: string; model: string }
  | { ok: false; reply: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function isCameraOn(): boolean {
  return visionOrchestrator.getState().status === 'active';
}

function friendlyCameraError(raw: string | null): string {
  const msg = (raw || '').trim();
  if (!msg) return "I couldn't open the camera. The browser didn't report why — check that a webcam is connected and not used by another app.";
  return `I couldn't open the camera. ${msg}`;
}

export async function startCameraForJarvis(): Promise<CameraStartResult> {
  if (isCameraOn()) return { ok: true, alreadyOn: true };
  const started = await visionOrchestrator.startCamera();
  const state = visionOrchestrator.getState();
  if (!started || state.status !== 'active') {
    return { ok: false, reply: friendlyCameraError(state.error) };
  }
  return { ok: true, alreadyOn: false };
}

export function stopCameraForJarvis(): string {
  const status = visionOrchestrator.getState().status;
  if (status !== 'active' && status !== 'paused' && status !== 'requesting') {
    return 'The camera was already off.';
  }
  visionOrchestrator.stopAll();
  return visionOrchestrator.getState().status === 'active'
    ? 'I asked the camera to stop, but it still reports as active. Please use the stop button on the camera indicator.'
    : 'Camera deactivated.';
}

export async function observeForJarvis(
  question: string,
  opts: { startIfNeeded: boolean },
): Promise<ObserveResult> {
  let justStarted = false;
  if (!isCameraOn()) {
    if (!opts.startIfNeeded) {
      return { ok: false, reply: 'The camera is off. Say "turn on the camera" and I will take a look.' };
    }
    const start = await startCameraForJarvis();
    if (!start.ok) return start;
    justStarted = !start.alreadyOn;
  }
  // Webcams need a moment for auto-exposure; the first frames are often black.
  if (justStarted) await sleep(700);

  const prompt = [
    'You are the eyes of a personal assistant. Describe what is clearly visible in this live webcam frame and answer the user\'s request.',
    'If the user asks to read text, transcribe it exactly. Do not guess at anything unclear; say what is uncertain.',
    `User request: ${question}`,
  ].join('\n');
  const res = await visionOrchestrator.analyzeCurrentFrameWithCloud(prompt);
  if (!res || !res.text?.trim()) {
    const local = await visionOrchestrator.describeCurrentFrameLocally(question);
    if (local) return { ok: true, observation: local, model: 'local-vision' };
    const err = visionOrchestrator.getState().cloudError;
    return {
      ok: false,
      reply: `I couldn't analyse the camera view. ${err || 'The vision model returned nothing.'}`,
    };
  }
  return { ok: true, observation: res.text.trim(), model: res.model };
}
