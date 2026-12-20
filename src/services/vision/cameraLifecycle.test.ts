import test from 'node:test';
import assert from 'node:assert/strict';
import { CameraManager } from './CameraManager.ts';
import { DEFAULT_VISION_SETTINGS } from '../../types/vision.ts';

test('stopping during a pending camera request releases the eventual stream', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let complete!: (stream: MediaStream) => void;
  let stopped = 0;
  const pending = new Promise<MediaStream>((resolve) => { complete = resolve; });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { mediaDevices: { getUserMedia: () => pending, addEventListener() {}, removeEventListener() {} } },
  });
  try {
    const camera = new CameraManager();
    const start = camera.startPrimary(DEFAULT_VISION_SETTINGS.camera);
    assert.equal(camera.getStatus(), 'requesting');
    camera.stopAll();
    const track = { stop: () => { stopped++; } };
    complete({ getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream);
    const result = await start;
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, 'CANCELLED');
    assert.equal(stopped, 1);
    assert.equal(camera.getStatus(), 'idle');
    assert.equal(camera.getPrimaryStream(), null);
    camera.destroy();
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});
