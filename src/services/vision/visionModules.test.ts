import assert from 'node:assert/strict';
import test from 'node:test';
import {
  answerLocalObjectQuestion,
  ObjectTrackingService,
} from './ObjectTrackingService.ts';
import { HandGestureService } from './HandGestureService.ts';
import {
  analyzeColorAndShape,
  evaluateScannedCodeSafety,
} from './LocalAnalyzers.ts';
import {
  buildSceneSummary,
  visualMemoryService,
} from './SceneAndMemoryService.ts';
import { buildCameraConstraintAttempts } from './CameraManager.ts';
import type { DetectedObject, NormalizedPoint } from '../../types/vision.ts';

function makeHandLandmarks(opts: {
  thumb: boolean;
  index: boolean;
  middle: boolean;
  ring: boolean;
  pinky: boolean;
  thumbDown?: boolean;
  pinch?: boolean;
}): NormalizedPoint[] {
  const lm: NormalizedPoint[] = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.8 }));
  // Wrist & MCP baseline
  lm[0] = { x: 0.5, y: 0.8 };
  lm[5] = { x: 0.42, y: 0.62 };
  lm[9] = { x: 0.5, y: 0.6 };
  lm[13] = { x: 0.58, y: 0.62 };
  lm[17] = { x: 0.64, y: 0.66 };

  const setFinger = (mcp: number, pip: number, dip: number, tip: number, x: number, extended: boolean) => {
    lm[mcp] = { x, y: 0.62 };
    if (extended) {
      lm[pip] = { x, y: 0.48 };
      lm[dip] = { x, y: 0.36 };
      lm[tip] = { x, y: 0.24 };
    } else {
      lm[pip] = { x, y: 0.6 };
      lm[dip] = { x, y: 0.66 };
      lm[tip] = { x, y: 0.7 };
    }
  };

  setFinger(5, 6, 7, 8, 0.42, opts.index);
  setFinger(9, 10, 11, 12, 0.5, opts.middle);
  setFinger(13, 14, 15, 16, 0.58, opts.ring);
  setFinger(17, 18, 19, 20, 0.65, opts.pinky);

  // Thumb
  lm[1] = { x: 0.41, y: 0.74 };
  lm[2] = { x: 0.36, y: 0.68 };
  if (opts.thumbDown) {
    lm[3] = { x: 0.32, y: 0.78 };
    lm[4] = { x: 0.3, y: 0.88 };
  } else if (opts.thumb) {
    lm[3] = { x: 0.28, y: 0.56 };
    lm[4] = { x: 0.22, y: 0.44 };
  } else {
    lm[3] = { x: 0.42, y: 0.68 };
    lm[4] = { x: 0.46, y: 0.67 };
  }

  if (opts.pinch) {
    lm[4] = { x: 0.4, y: 0.48 };
    lm[8] = { x: 0.41, y: 0.47 };
    lm[6] = { x: 0.41, y: 0.55 };
    lm[7] = { x: 0.41, y: 0.5 };
  }
  return lm;
}

test('ObjectTrackingService tracks entry, movement, stationary, exit, and local Q&A', () => {
  const tracker = new ObjectTrackingService();
  const frame1: DetectedObject[] = [
    {
      id: '0',
      label: 'cup',
      confidence: 0.88,
      bbox: { x: 0.2, y: 0.4, width: 0.15, height: 0.2 },
      positionLabel: 'middle-left',
      relativeSize: 0.03,
    },
  ];
  const r1 = tracker.update(frame1, 1000, 0.4);
  assert.equal(r1.objects.length, 1);
  const trackId = r1.objects[0].trackId;
  assert.ok(trackId?.startsWith('tmp-'));
  assert.equal(r1.objects[0].movementState, 'new');
  assert.ok(r1.events.some((e) => e.kind === 'object_entered'));

  // Move right with same trackId
  const frame2: DetectedObject[] = [
    { ...frame1[0], bbox: { x: 0.3, y: 0.4, width: 0.15, height: 0.2 } },
  ];
  const r2 = tracker.update(frame2, 1200, 0.4);
  assert.equal(r2.objects[0].trackId, trackId);
  assert.equal(r2.objects[0].movementState, 'moving');
  assert.equal(r2.objects[0].movementDirection, 'right');

  // Local Q&A
  const countAns = answerLocalObjectQuestion('How many cups do you see?', r2.objects);
  assert.ok(countAns?.includes('1 cup'));
  const whereAns = answerLocalObjectQuestion('Where is the cup?', r2.objects);
  assert.ok(whereAns?.toLowerCase().includes('cup'));

  // Disappear after maxMissing frames
  let leftEvent = false;
  for (let i = 0; i < 6; i++) {
    const res = tracker.update([], 1400 + i * 200, 0.4);
    if (res.events.some((e) => e.kind === 'object_left')) leftEvent = true;
  }
  assert.equal(leftEvent, true);
});

test('HandGestureService classifies synthetic 21-point hand gestures accurately', () => {
  const svc = new HandGestureService();
  const cases: Array<{ name: string; opts: Parameters<typeof makeHandLandmarks>[0]; expected: string[] }> = [
    { name: 'Open palm / Stop', opts: { thumb: true, index: true, middle: true, ring: true, pinky: true }, expected: ['Open palm', 'Stop gesture'] },
    { name: 'Closed fist', opts: { thumb: false, index: false, middle: false, ring: false, pinky: false }, expected: ['Closed fist'] },
    { name: 'Peace sign', opts: { thumb: false, index: true, middle: true, ring: false, pinky: false }, expected: ['Peace sign'] },
    { name: 'Thumbs up', opts: { thumb: true, index: false, middle: false, ring: false, pinky: false }, expected: ['Thumbs up'] },
    { name: 'Thumbs down', opts: { thumb: true, index: false, middle: false, ring: false, pinky: false, thumbDown: true }, expected: ['Thumbs down'] },
    { name: 'Pinch', opts: { thumb: false, index: false, middle: false, ring: false, pinky: false, pinch: true }, expected: ['Pinch'] },
    { name: 'OK sign', opts: { thumb: false, index: false, middle: true, ring: true, pinky: true, pinch: true }, expected: ['OK sign'] },
  ];

  for (const c of cases) {
    svc.reset();
    const lm = makeHandLandmarks(c.opts);
    const out = svc.processHands(
      [{ landmarks: lm, handedness: 'Right', confidence: 0.9 }],
      1000,
      false,
      true,
    );
    assert.ok(
      c.expected.includes(out.hands[0].gesture),
      `${c.name}: expected one of ${c.expected.join('/')} but got "${out.hands[0].gesture}"`,
    );
  }
});

test('evaluateScannedCodeSafety blocks dangerous schemes and flags suspicious URLs', () => {
  const js = evaluateScannedCodeSafety('javascript:alert(1)');
  assert.equal(js.safeUrl, null);
  assert.ok(js.securityWarnings.length > 0);

  const dataUri = evaluateScannedCodeSafety('data:text/html,<script>alert(1)</script>');
  assert.equal(dataUri.safeUrl, null);

  const httpIp = evaluateScannedCodeSafety('http://192.168.1.5/login');
  assert.equal(httpIp.isUrl, true);
  assert.ok(httpIp.securityWarnings.some((w) => w.includes('HTTP')));
  assert.ok(httpIp.securityWarnings.some((w) => w.includes('IP address')));

  const puny = evaluateScannedCodeSafety('https://xn--pypal-4ve.com');
  assert.ok(puny.securityWarnings.some((w) => w.toLowerCase().includes('punycode')));

  const short = evaluateScannedCodeSafety('https://bit.ly/abc123');
  assert.ok(short.securityWarnings.some((w) => w.toLowerCase().includes('shortened')));

  const safe = evaluateScannedCodeSafety('https://openrouter.ai/models');
  assert.equal(safe.isUrl, true);
  assert.equal(safe.safeUrl, 'https://openrouter.ai/models');
  assert.equal(safe.securityWarnings.length, 0);
});

test('analyzeColorAndShape extracts dominant colours and brightness on synthetic frame', () => {
  const w = 64;
  const h = 48;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    // Solid vibrant purple frame (#7C3AED)
    data[i * 4] = 124;
    data[i * 4 + 1] = 58;
    data[i * 4 + 2] = 237;
    data[i * 4 + 3] = 255;
  }
  const fakeImageData = { data, width: w, height: h, colorSpace: 'srgb' } as ImageData;
  const res = analyzeColorAndShape(fakeImageData);
  assert.ok(res.dominantColors.length >= 1);
  assert.equal(res.dominantColors[0].name, 'Purple');
  assert.equal(res.contrastLevel, 'low');
  assert.equal(res.textureHint, 'smooth');
});

test('buildSceneSummary and visualMemoryService ground workspace context cleanly', () => {
  const objs: DetectedObject[] = [
    {
      id: '1',
      label: 'laptop',
      confidence: 0.91,
      bbox: { x: 0.25, y: 0.4, width: 0.45, height: 0.35 },
      positionLabel: 'center',
      relativeSize: 0.158,
    },
    {
      id: '2',
      label: 'cup',
      confidence: 0.82,
      bbox: { x: 0.72, y: 0.5, width: 0.1, height: 0.14 },
      positionLabel: 'middle-right',
      relativeSize: 0.014,
    },
  ];
  const scene = buildSceneSummary({ objects: objs, colorShape: null, faces: [], poses: [] });
  assert.equal(scene.environmentHint, 'workspace / desk area');
  assert.ok(scene.foregroundObjects.includes('laptop'));
  assert.ok(scene.backgroundObjects.includes('cup'));
  assert.ok(scene.relations.length >= 1);

  visualMemoryService.clear(false);
  visualMemoryService.addEntry({
    summary: scene.description,
    objects: ['laptop', 'cup'],
    sceneHint: scene.environmentHint,
    source: 'local',
  });
  assert.equal(visualMemoryService.getEntries().length, 1);
  assert.ok(visualMemoryService.getContextBlockForPrompt().includes('laptop'));
  visualMemoryService.clear(false);
  assert.equal(visualMemoryService.getEntries().length, 0);
});

test('buildCameraConstraintAttempts always includes progressive fallbacks down to plain video:true', () => {
  const withDevice = buildCameraConstraintAttempts({
    primaryDeviceId: 'stale-usb-123',
    resolution: 'auto',
    frameRate: 24,
  });
  assert.equal(withDevice.length, 3);
  assert.deepEqual((withDevice[0].video as MediaTrackConstraints).deviceId, { exact: 'stale-usb-123' });
  assert.deepEqual((withDevice[1].video as MediaTrackConstraints).deviceId, { ideal: 'stale-usb-123' });
  assert.equal(withDevice[2].video, true);

  const defaultCam = buildCameraConstraintAttempts({
    primaryDeviceId: '',
    resolution: '720p',
    frameRate: 24,
  });
  assert.equal(defaultCam.length, 2);
  assert.equal((defaultCam[0].video as MediaTrackConstraints).facingMode, 'user');
  assert.equal(defaultCam[1].video, true);
});

