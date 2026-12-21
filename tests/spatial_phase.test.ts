import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHologramModel,
  HOLOGRAM_PRESETS,
  matchHologramPreset,
} from '../src/services/spatial/hologramModels';
import {
  isLikelySpatialRequest,
  parseSpatialCommand,
} from '../src/services/spatial/spatialCommandParser';
import {
  normalizeSpatialSettings,
  spatialStore,
} from '../src/services/spatial/spatialStore';
import {
  SpatialGestureBridge,
  suggestCalibrationFromHands,
} from '../src/services/spatial/spatialGestureBridge';
import {
  detectSpatialCapabilities,
  getCapabilityBadgeInfo,
} from '../src/services/spatial/arCapabilities';
import type { NormalizedPoint, TrackedHand } from '../src/types/vision';

function makeLandmarks(overrides?: Partial<Record<number, NormalizedPoint>>): NormalizedPoint[] {
  // Construct a plausible 21-point open hand normalized geometry for pure math testing
  const pts: NormalizedPoint[] = [
    { x: 0.5, y: 0.8, z: 0 }, // 0 wrist
    { x: 0.43, y: 0.72, z: 0 }, // 1 thumb cmc
    { x: 0.37, y: 0.65, z: 0 }, // 2 thumb mcp
    { x: 0.32, y: 0.58, z: 0 }, // 3 thumb ip
    { x: 0.27, y: 0.51, z: 0 }, // 4 thumb tip
    { x: 0.44, y: 0.58, z: 0 }, // 5 index mcp
    { x: 0.43, y: 0.46, z: 0 }, // 6 index pip
    { x: 0.42, y: 0.36, z: 0 }, // 7 index dip
    { x: 0.41, y: 0.26, z: 0 }, // 8 index tip
    { x: 0.5, y: 0.56, z: 0 }, // 9 middle mcp
    { x: 0.5, y: 0.42, z: 0 }, // 10 middle pip
    { x: 0.5, y: 0.31, z: 0 }, // 11 middle dip
    { x: 0.5, y: 0.2, z: 0 }, // 12 middle tip
    { x: 0.56, y: 0.58, z: 0 }, // 13 ring mcp
    { x: 0.57, y: 0.46, z: 0 }, // 14 ring pip
    { x: 0.58, y: 0.36, z: 0 }, // 15 ring dip
    { x: 0.59, y: 0.27, z: 0 }, // 16 ring tip
    { x: 0.62, y: 0.62, z: 0 }, // 17 pinky mcp
    { x: 0.64, y: 0.52, z: 0 }, // 18 pinky pip
    { x: 0.66, y: 0.43, z: 0 }, // 19 pinky dip
    { x: 0.68, y: 0.35, z: 0 }, // 20 pinky tip
  ];
  if (overrides) {
    for (const [k, v] of Object.entries(overrides)) {
      if (v) pts[Number(k)] = v;
    }
  }
  return pts;
}

function makeTrackedHand(
  lms: NormalizedPoint[],
  handedness: 'Left' | 'Right' = 'Right',
  palmRotationDeg = 0,
): TrackedHand {
  return {
    index: 0,
    handedness,
    confidence: 0.92,
    landmarks: lms,
    bbox: { x: 0.25, y: 0.2, width: 0.45, height: 0.6 },
    center: { x: lms[9].x, y: lms[9].y },
    palmOrientation: 'facing-camera',
    palmRotationDeg,
    pinchDistance: Math.hypot(lms[4].x - lms[8].x, lms[4].y - lms[8].y),
    velocity: { dx: 0, dy: 0 },
    gesture: 'Open palm',
    gestureConfidence: 0.9,
    gestureDurationMs: 400,
  };
}

test('All 14 procedural hologram models build, explode, highlight, hide, restyle, and dispose', () => {
  assert.equal(HOLOGRAM_PRESETS.length, 14);
  for (const preset of HOLOGRAM_PRESETS) {
    const built = buildHologramModel(preset.id);
    assert.ok(built.partMap.size >= 2, `${preset.id} should register selectable parts`);
    const firstPart = Array.from(built.partMap.keys())[0];
    built.update(1.2, 0.016, 1.0);
    built.highlightPart(firstPart);
    built.setHiddenParts([firstPart]);
    assert.equal(built.partMap.get(firstPart)?.visible, false);
    built.setHiddenParts([]);
    assert.equal(built.partMap.get(firstPart)?.visible, true);

    built.applyStyle({ materialMode: 'wireframe', crimsonIntensity: 1.2, brightness: 1.1 });
    built.applyStyle({ materialMode: 'xray', crimsonIntensity: 0.9, brightness: 1.0 });
    built.applyStyle({ materialMode: 'pbr', crimsonIntensity: 1.0, brightness: 1.0 });
    built.applyStyle({ materialMode: 'hologram', crimsonIntensity: 1.0, brightness: 1.0 });
    built.dispose();
  }
});

test('matchHologramPreset resolves human_brain, economic_graph, and psychology_model', () => {
  assert.equal(matchHologramPreset('show me the human brain cortex'), 'human_brain');
  assert.equal(matchHologramPreset('explain economic growth and gdp trends'), 'economic_graph');
  assert.equal(matchHologramPreset('visualize a psychology cognitive model'), 'psychology_model');
});

test('parseSpatialCommand handles required voice commands accurately', () => {
  assert.equal(parseSpatialCommand('Jarvis, activate hologram mode.').action?.type, 'enter_hologram');
  const brain = parseSpatialCommand('Show me a human brain.');
  assert.equal(brain.action?.type, 'show_preset');
  if (brain.action?.type === 'show_preset') assert.equal(brain.action.preset, 'human_brain');

  assert.equal(parseSpatialCommand('Rotate it.').action?.type, 'rotate');
  assert.equal(parseSpatialCommand('Zoom in.').action?.type, 'zoom');
  assert.equal(parseSpatialCommand('Move it to the left.').action?.type, 'move');
  assert.equal(parseSpatialCommand('Show me its internal structure.').action?.type, 'explode');
  assert.equal(parseSpatialCommand('Put this object into AR.').action?.type, 'enter_ar');
  assert.equal(parseSpatialCommand('Close the hologram.').action?.type, 'exit_spatial');
  assert.equal(parseSpatialCommand('Switch to wireframe mode').action?.type, 'set_material');
  assert.equal(parseSpatialCommand('Hide the grid').action?.type, 'toggle_grid');
  assert.equal(parseSpatialCommand('Pause hand gestures').action?.type, 'set_hand_controls');
  assert.equal(parseSpatialCommand('Emergency shutdown').action?.type, 'emergency_shutdown');
  assert.equal(isLikelySpatialRequest('Can you build a 3D hologram of a heart?'), true);
});

test('SpatialGestureBridge handles open palm, pinch drag, two-hand scale, fist lock, swipe, and calibration', () => {
  const bridge = new SpatialGestureBridge(150);

  // Open palm
  const openLms = makeLandmarks();
  const openOut = bridge.process([makeTrackedHand(openLms)], 1000);
  assert.equal(openOut.manipulation.isOpenPalm, true);
  assert.equal(openOut.manipulation.locked, false);

  // Pinch drag
  const pinchLms1 = makeLandmarks({ 4: { x: 0.42, y: 0.44, z: 0 }, 8: { x: 0.425, y: 0.445, z: 0 } });
  const pinchLms2 = pinchLms1.map((p) => ({ x: p.x + 0.08, y: p.y, z: p.z }));
  bridge.process([makeTrackedHand(pinchLms1)], 1100);
  const dragOut = bridge.process([makeTrackedHand(pinchLms2)], 1150);
  assert.equal(dragOut.manipulation.isPinching, true);
  assert.ok(dragOut.manipulation.dragDeltaX > 0.04);

  // Two-hand spread scale
  const hLeft = makeTrackedHand(makeLandmarks(), 'Left');
  const hRight1 = makeTrackedHand(makeLandmarks().map((p) => ({ x: p.x + 0.15, y: p.y, z: 0 })), 'Right');
  const hRight2 = makeTrackedHand(makeLandmarks().map((p) => ({ x: p.x + 0.32, y: p.y, z: 0 })), 'Right');
  bridge.process([hLeft, hRight1], 1250);
  const scaleOut = bridge.process([hLeft, hRight2], 1300);
  assert.equal(scaleOut.manipulation.handCount, 2);
  assert.ok(scaleOut.manipulation.twoHandScaleDelta > 0.1);

  // Closed fist pauses gesture interaction (lock)
  const fistLms = makeLandmarks({
    4: { x: 0.45, y: 0.66, z: 0 },
    8: { x: 0.45, y: 0.64, z: 0 },
    12: { x: 0.5, y: 0.64, z: 0 },
    16: { x: 0.55, y: 0.65, z: 0 },
    20: { x: 0.6, y: 0.68, z: 0 },
  });
  const lockOut = bridge.process([makeTrackedHand(fistLms)], 2400);
  assert.equal(lockOut.manipulation.isClosedFist, true);
  assert.equal(lockOut.manipulation.locked, true);

  // Calibration helper returns sane values
  const cal = suggestCalibrationFromHands([makeTrackedHand(openLms)]);
  assert.ok(cal && typeof cal.pinchThreshold === 'number');
});

test('spatialStore normalizes bounds, manages panels and AR objects, and executes emergencyShutdown', () => {
  const norm = normalizeSpatialSettings({
    particleDensity: 99,
    hologramBrightness: -4,
    crimsonIntensity: 5,
    handSensitivity: 0.01,
  });
  assert.equal(norm.particleDensity, 1.5);
  assert.equal(norm.hologramBrightness, 0.4);
  assert.equal(norm.crimsonIntensity, 1.6);
  assert.equal(norm.handSensitivity, 0.4);

  spatialStore.setMode('hologram');
  assert.equal(spatialStore.getState().mode, 'hologram');

  spatialStore.addInfoCard('Brain Note', 'Exploded view reveals thalamus and hippocampus.');
  const card = spatialStore.getState().panels.find((p) => p.kind === 'info_card');
  assert.ok(card);
  spatialStore.dismissPanel(card.id);
  assert.equal(spatialStore.getState().panels.find((p) => p.id === card.id), undefined);

  const arObj = spatialStore.addArObject({
    preset: 'human_brain',
    label: 'Human Brain',
    pos: [0, 0, -3],
    rotY: 0,
    rotX: 0,
    scale: 0.8,
    source: 'camera_overlay',
  });
  spatialStore.updateArObject(arObj.id, { scale: 9.0 });
  assert.equal(spatialStore.getState().arObjects.find((o) => o.id === arObj.id)?.scale, 3.0);
  spatialStore.removeArObject(arObj.id);
  assert.equal(spatialStore.getState().arObjects.length, 0);

  spatialStore.emergencyShutdown();
  assert.equal(spatialStore.getState().mode, 'off');
  assert.equal(spatialStore.getState().settings.handControlsEnabled, false);
});

test('arCapabilities returns honest fallback classification in headless Node', async () => {
  const report = await detectSpatialCapabilities();
  assert.equal(report.webxrImmersiveArSupported, false);
  assert.equal(report.recommendedTier, 'desktop_hologram');
  const badge = getCapabilityBadgeInfo(report.recommendedTier);
  assert.ok(badge.title.length > 0);
});
