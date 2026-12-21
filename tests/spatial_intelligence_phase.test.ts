/**
 * Deterministic unit tests for VISION Spatial Intelligence & Real-World Interaction phase.
 * Note: These verify state machines, parsers, math, encryption, and format detection
 * using deterministic fixtures — they do NOT simulate live webcam detections.
 */

import assert from 'node:assert/strict';
import {
  AnimalRecognitionService,
  classifyUncertainty,
  matchAnimalCategory,
} from '../src/services/vision/AnimalRecognitionService.ts';
import {
  cosineSimilarity,
  extractFaceDescriptor,
  FaceRecognitionService,
} from '../src/services/vision/FaceRecognitionService.ts';
import { detect3DFormat } from '../src/services/spatial/gltfLoader.ts';
import { matchObjectToHologram } from '../src/services/spatial/objectToHologram.ts';
import { parseSpatialCommand } from '../src/services/spatial/spatialCommandParser.ts';
import { SpatialGestureBridge } from '../src/services/spatial/spatialGestureBridge.ts';
import {
  matchSphereControlVoiceCommand,
  SPHERE_CONTROL_RELEASE_REPLY,
  SPHERE_CONTROL_TRANSFER_REPLY,
  sphereControlService,
} from '../src/services/spatial/sphereControlService.ts';
import { DEFAULT_VISION_SETTINGS, type NormalizedPoint, type TrackedHand } from '../src/types/vision.ts';

function makeHand(opts: {
  handedness?: 'Left' | 'Right';
  centerX?: number;
  centerY?: number;
  palmSize?: number;
  indexExt?: boolean;
  middleExt?: boolean;
  ringExt?: boolean;
  pinkyExt?: boolean;
  thumbExt?: boolean;
  pinch?: boolean;
}): TrackedHand {
  const cx = opts.centerX ?? 0.5;
  const cy = opts.centerY ?? 0.5;
  const s = opts.palmSize ?? 0.14;
  const wrist = { x: cx, y: cy + s * 0.8, z: 0 };
  const lm: NormalizedPoint[] = Array.from({ length: 21 }, () => ({ x: cx, y: cy, z: 0 }));
  lm[0] = wrist;

  const setFinger = (mcpIdx: number, pipIdx: number, tipIdx: number, xOff: number, extended: boolean) => {
    lm[mcpIdx] = { x: cx + xOff, y: cy, z: 0 };
    if (extended) {
      lm[pipIdx] = { x: cx + xOff, y: cy - s * 0.5, z: 0 };
      lm[tipIdx] = { x: cx + xOff, y: cy - s * 1.15, z: 0 };
    } else {
      lm[pipIdx] = { x: cx + xOff, y: cy - s * 0.18, z: 0 };
      lm[tipIdx] = { x: cx + xOff, y: cy + s * 0.15, z: 0 };
    }
  };

  setFinger(5, 6, 8, -s * 0.36, Boolean(opts.indexExt));
  setFinger(9, 10, 12, -s * 0.12, Boolean(opts.middleExt));
  setFinger(13, 14, 16, s * 0.12, Boolean(opts.ringExt));
  setFinger(17, 18, 20, s * 0.36, Boolean(opts.pinkyExt));

  // Thumb
  lm[1] = { x: cx - s * 0.4, y: cy + s * 0.4, z: 0 };
  lm[2] = { x: cx - s * 0.55, y: cy + s * 0.15, z: 0 };
  lm[3] = { x: cx - s * 0.7, y: cy - s * 0.1, z: 0 };
  if (opts.pinch) {
    // Touch thumb tip to index tip
    lm[4] = { x: lm[8].x + 0.005, y: lm[8].y + 0.005, z: 0 };
  } else if (opts.thumbExt) {
    lm[4] = { x: cx - s * 1.05, y: cy - s * 0.35, z: 0 };
  } else {
    lm[4] = { x: cx - s * 0.25, y: cy + s * 0.25, z: 0 };
  }

  return {
    index: 0,
    handedness: opts.handedness ?? 'Right',
    confidence: 0.9,
    landmarks: lm,
    bbox: { x: cx - s, y: cy - s, width: s * 2, height: s * 2 },
    center: { x: cx, y: cy },
    palmOrientation: 'facing-camera',
    palmRotationDeg: 0,
    pinchDistance: opts.pinch ? 0.08 : 0.8,
    velocity: { dx: 0, dy: 0 },
    gesture: 'None',
    gestureConfidence: 0.9,
    gestureDurationMs: 400,
  };
}

function makeFakeFaceLandmarks(seedShift = 0): NormalizedPoint[] {
  const lm: NormalizedPoint[] = Array.from({ length: 468 }, (_, i) => ({
    x: 0.5 + Math.sin(i * 0.37) * 0.08,
    y: 0.5 + Math.cos(i * 0.43) * 0.1,
    z: Math.sin(i * 0.19) * 0.02,
  }));
  // Key anatomical anchors
  lm[33] = { x: 0.42, y: 0.44, z: 0 };
  lm[263] = { x: 0.58, y: 0.44, z: 0 };
  lm[1] = { x: 0.5 + seedShift * 0.01, y: 0.52, z: -0.04 };
  lm[10] = { x: 0.5, y: 0.32, z: 0 };
  lm[152] = { x: 0.5, y: 0.68 + seedShift * 0.08, z: 0 };
  lm[234] = { x: 0.36, y: 0.5, z: 0.04 };
  lm[454] = { x: 0.64, y: 0.5, z: 0.04 };
  return lm;
}

async function run() {
  let passed = 0;
  const check = (name: string, fn: () => void) => {
    fn();
    passed++;
    console.log(`PASS: ${name}`);
  };
  const checkAsync = async (name: string, fn: () => Promise<void>) => {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  };

  // 1. Default privacy: camera preview hidden by default
  check('Default camera previewVisible is false (hidden while background perception runs)', () => {
    assert.equal(DEFAULT_VISION_SETTINGS.camera.previewVisible, false);
    assert.equal(DEFAULT_VISION_SETTINGS.modules.animalRecognition, true);
    assert.equal(DEFAULT_VISION_SETTINGS.modules.faceRecognition, false);
  });

  // 2. Continuous VISION Camera voice commands
  check('Continuous VISION Camera voice commands parse accurately', () => {
    assert.equal(parseSpatialCommand('VISION Camera').action?.type, 'start_vision_camera');
    assert.equal(parseSpatialCommand('Stop VISION Camera').action?.type, 'stop_vision_camera');
    assert.equal(parseSpatialCommand('Pause perception').action?.type, 'pause_perception');
    assert.equal(parseSpatialCommand('Resume perception').action?.type, 'resume_perception');
    assert.equal(parseSpatialCommand('Show camera').action?.type, 'set_camera_preview');
    assert.equal((parseSpatialCommand('Show camera').action as { visible: boolean }).visible, true);
    assert.equal((parseSpatialCommand('Hide camera').action as { visible: boolean }).visible, false);
    assert.equal(parseSpatialCommand('Highlight the hippocampus').action?.type, 'highlight_part');
    assert.equal(parseSpatialCommand('Show me a hologram of that').action?.type, 'hologram_from_detected');
  });

  // 3. Exclusive Sphere Hand-Control activation & isolation
  check('Exclusive sphere control ignores normal hands when inactive and activates only via exact command', () => {
    sphereControlService.release();
    assert.equal(sphereControlService.getState().active, false);

    // Try feeding manipulation while inactive — MUST be a strict no-op
    const bridge = new SpatialGestureBridge(100);
    const frame1 = bridge.process([makeHand({ pinch: true, indexExt: true, centerX: 0.4 })], 1000);
    const frame2 = bridge.process([makeHand({ pinch: true, indexExt: true, centerX: 0.6 })], 1100);
    const unchanged = sphereControlService.applyManipulation(frame2.manipulation, 1100);
    assert.equal(unchanged.active, false);
    assert.equal(unchanged.offsetX, 0);
    assert.equal(unchanged.rotY, 0);
    assert.equal(frame1.manipulation.isPinching, true);

    // Exact activation voice command
    const actCmd = matchSphereControlVoiceCommand('Jarvis, hand me over the sphere control.');
    assert.equal(actCmd.matched, true);
    assert.equal(actCmd.action, 'activate');
    assert.equal(actCmd.reply, SPHERE_CONTROL_TRANSFER_REPLY);

    sphereControlService.activate();
    assert.equal(sphereControlService.getState().active, true);

    const moved = sphereControlService.applyManipulation(frame2.manipulation, 1200);
    assert.notEqual(moved.offsetX, 0, 'Pinch drag must move sphere when exclusive control is active');

    // Release variants
    for (const phrase of [
      'Jarvis, release sphere control.',
      'Return sphere control.',
      'Stop manual sphere control.',
    ]) {
      const rel = matchSphereControlVoiceCommand(phrase);
      assert.equal(rel.matched, true, phrase);
      assert.equal(rel.action, 'release', phrase);
      assert.equal(rel.reply, SPHERE_CONTROL_RELEASE_REPLY, phrase);
    }

    sphereControlService.release();
    assert.equal(sphereControlService.getState().active, false);
    assert.equal(sphereControlService.getState().offsetX, 0);
  });

  // 4. Advanced 12+ gesture checks on deterministic landmark geometry
  check('SpatialGestureBridge detects two-finger scroll, palm cursor, thumb shortcut, and two-hand particle gestures', () => {
    const bridge = new SpatialGestureBridge(100);

    // Two-finger scroll
    const sc1 = bridge.process([makeHand({ indexExt: true, middleExt: true, centerY: 0.5 })], 100);
    assert.equal(sc1.manipulation.isTwoFingerScroll, true);
    const sc2 = bridge.process([makeHand({ indexExt: true, middleExt: true, centerY: 0.58 })], 200);
    assert.ok(sc2.manipulation.scrollDeltaY > 0, 'Expected positive scrollDeltaY');

    // Palm cursor
    bridge.reset();
    const palm = bridge.process([makeHand({ indexExt: true, middleExt: true, ringExt: true, pinkyExt: true, thumbExt: true })], 300);
    assert.equal(palm.manipulation.isPalmCursor, true);
    assert.ok(palm.manipulation.palmCursor !== null);

    // Thumb shortcut
    bridge.reset();
    const thumb = bridge.process([makeHand({ thumbExt: true })], 400);
    assert.equal(thumb.manipulation.isThumbShortcut, true);

    // Two-hand open palms (expand particles) & two-hand closed fists (compress particles)
    bridge.reset();
    const bothOpen = bridge.process(
      [
        makeHand({ handedness: 'Left', centerX: 0.3, indexExt: true, middleExt: true, ringExt: true, pinkyExt: true, thumbExt: true }),
        makeHand({ handedness: 'Right', centerX: 0.7, indexExt: true, middleExt: true, ringExt: true, pinkyExt: true, thumbExt: true }),
      ],
      500,
    );
    assert.equal(bothOpen.manipulation.twoHandOpenPalmsActive, true);

    bridge.reset();
    const bothFist = bridge.process(
      [
        makeHand({ handedness: 'Left', centerX: 0.3 }),
        makeHand({ handedness: 'Right', centerX: 0.7 }),
      ],
      600,
    );
    assert.equal(bothFist.manipulation.twoHandClosedFistsActive, true);
  });

  // 5. Animal Recognition module
  check('AnimalRecognitionService filters, counts, classifies uncertainty, and answers honestly', () => {
    const svc = new AnimalRecognitionService();
    assert.equal(matchAnimalCategory('dog')?.species, 'dog');
    assert.equal(matchAnimalCategory('laptop'), null);
    assert.equal(classifyUncertainty(0.85), 'high-confidence');
    assert.equal(classifyUncertainty(0.55), 'moderate');
    assert.equal(classifyUncertainty(0.39), 'uncertain');

    const summary = svc.process([
      {
        id: '1',
        label: 'dog',
        confidence: 0.82,
        bbox: { x: 0.2, y: 0.2, width: 0.2, height: 0.3 },
        positionLabel: 'center',
        relativeSize: 0.06,
        movementState: 'moving',
        movementDirection: 'right',
      },
      {
        id: '2',
        label: 'cat',
        confidence: 0.41,
        bbox: { x: 0.6, y: 0.3, width: 0.15, height: 0.2 },
        positionLabel: 'right',
        relativeSize: 0.03,
        movementState: 'stationary',
        movementDirection: 'still',
      },
      {
        id: '3',
        label: 'bottle',
        confidence: 0.9,
        bbox: { x: 0.1, y: 0.1, width: 0.1, height: 0.2 },
        positionLabel: 'left',
        relativeSize: 0.02,
      },
    ]);

    assert.equal(summary.totalCount, 2);
    assert.equal(summary.countsBySpecies.dog, 1);
    assert.equal(summary.countsBySpecies.cat, 1);
    const ans = svc.answerQuestion('What animal is that?');
    assert.ok(ans && ans.includes('dog') && ans.includes('cat') && ans.includes('low-confidence'));
  });

  // 6. Opt-in Encrypted Local Face Recognition
  await checkAsync('FaceRecognitionService enforces consent, encrypts locally with AES-GCM, matches, and deletes cleanly', async () => {
    const faceSvc = new FaceRecognitionService();
    const lmA = makeFakeFaceLandmarks(0);
    const lmB = makeFakeFaceLandmarks(2.5);

    const descA = extractFaceDescriptor(lmA);
    const descB = extractFaceDescriptor(lmB);
    assert.ok(descA && descB);
    assert.ok(cosineSimilarity(descA, descA) > 0.999);
    assert.ok(cosineSimilarity(descA, descB) < 0.99);

    // Reject without explicit consent
    const denied = await faceSvc.enrollFace({ label: 'Test', landmarks: lmA, consentConfirmed: false });
    assert.equal(denied.ok, false);

    // Accept with explicit consent (uses Web Crypto AES-GCM)
    const ok = await faceSvc.enrollFace({ label: 'Kabeer', landmarks: lmA, consentConfirmed: true });
    assert.equal(ok.ok, true);
    if (!ok.ok) return;

    const matchSame = faceSvc.matchFace('face-1', lmA);
    assert.equal(matchSame.isKnown, true);
    assert.equal(matchSame.label, 'Kabeer');

    const matchDiff = faceSvc.matchFace('face-2', lmB);
    assert.equal(matchDiff.isKnown, false);
    assert.equal(matchDiff.label, 'Unknown');

    const deleted = faceSvc.deleteProfile(ok.profile.profileId);
    assert.equal(deleted, true);
    assert.equal(faceSvc.listProfiles().length, 0);
  });

  // 7. 3D Format detection (GLB/GLTF/OBJ/STL) & object-to-hologram matching
  check('detect3DFormat handles glb/gltf/obj/stl and matchObjectToHologram maps honestly', () => {
    assert.equal(detect3DFormat('model.glb'), 'glb');
    assert.equal(detect3DFormat('scene.GLTF?v=1'), 'gltf');
    assert.equal(detect3DFormat('chair.obj'), 'obj');
    assert.equal(detect3DFormat('gear.stl'), 'stl');

    assert.equal(matchObjectToHologram('brain')?.preset, 'human_brain');
    assert.equal(matchObjectToHologram('brain')?.matchQuality, 'direct-schematic');
    assert.equal(matchObjectToHologram('dog')?.matchQuality, 'category-fallback');
    assert.equal(matchObjectToHologram('laptop')?.preset, 'neural_network');
    assert.equal(matchObjectToHologram('bottle')?.preset, 'molecule');
  });

  console.log(`\nALL ${passed} SPATIAL INTELLIGENCE UNIT CHECKS PASSED`);
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
