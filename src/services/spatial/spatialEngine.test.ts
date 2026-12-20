import assert from 'node:assert/strict';
import test from 'node:test';
import { HandGestureService, SUPPORTED_24_GESTURES } from '../vision/HandGestureService.ts';
import { answerLocalObjectQuestion } from '../vision/ObjectTrackingService.ts';
import {
  connectLastTwoShapes,
  convertFreehandToShape,
  createFlowchartTemplate,
  createGraphTemplate,
  createMindMapTemplate,
  createScientificDiagramTemplate,
  exportDiagramToSvg,
} from './diagramEngine.ts';
import { resolveGestureAction } from './gestureActionController.ts';
import { HOLOGRAM_PRESETS, matchHologramPreset } from './hologramModels.ts';
import { interpretVoiceControlCommand } from '../multiBrain/voiceCommandInterpreter.ts';
import {
  DEFAULT_PERMANENT_VOICE_CONFIG,
  PERMANENT_VOICE_DEFAULT_SPEED,
  PERMANENT_VOICE_MAX_SPEED,
  PERMANENT_VOICE_MIN_SPEED,
  clampSpeechSpeed,
} from '../permanentVoiceConfig.ts';
import type { NormalizedPoint } from '../../types/vision.ts';

function makeOpenPalm(centerX: number, centerY: number): NormalizedPoint[] {
  const lm: NormalizedPoint[] = Array.from({ length: 21 }, () => ({ x: centerX, y: centerY }));
  // Wrist
  lm[0] = { x: centerX, y: centerY + 0.14 };
  // Thumb extended out
  lm[1] = { x: centerX - 0.04, y: centerY + 0.09 };
  lm[2] = { x: centerX - 0.07, y: centerY + 0.05 };
  lm[3] = { x: centerX - 0.1, y: centerY + 0.02 };
  lm[4] = { x: centerX - 0.13, y: centerY - 0.01 };
  // Index
  lm[5] = { x: centerX - 0.04, y: centerY + 0.02 };
  lm[6] = { x: centerX - 0.045, y: centerY - 0.04 };
  lm[7] = { x: centerX - 0.045, y: centerY - 0.09 };
  lm[8] = { x: centerX - 0.045, y: centerY - 0.13 };
  // Middle
  lm[9] = { x: centerX, y: centerY + 0.01 };
  lm[10] = { x: centerX, y: centerY - 0.05 };
  lm[11] = { x: centerX, y: centerY - 0.11 };
  lm[12] = { x: centerX, y: centerY - 0.15 };
  // Ring
  lm[13] = { x: centerX + 0.04, y: centerY + 0.02 };
  lm[14] = { x: centerX + 0.04, y: centerY - 0.04 };
  lm[15] = { x: centerX + 0.04, y: centerY - 0.09 };
  lm[16] = { x: centerX + 0.04, y: centerY - 0.13 };
  // Pinky
  lm[17] = { x: centerX + 0.08, y: centerY + 0.04 };
  lm[18] = { x: centerX + 0.08, y: centerY - 0.01 };
  lm[19] = { x: centerX + 0.08, y: centerY - 0.05 };
  lm[20] = { x: centerX + 0.08, y: centerY - 0.09 };
  return lm;
}

test('HandGestureService detects directional swipe right with cooldown gating', () => {
  const svc = new HandGestureService();
  let lastEvent = null;
  const xs = [0.2, 0.34, 0.48, 0.62, 0.76];
  xs.forEach((x, idx) => {
    const res = svc.processHands(
      [{ landmarks: makeOpenPalm(x, 0.5), handedness: 'Right', confidence: 0.9 }],
      1000 + idx * 70,
      false,
      true,
      { sensitivity: 1.0, cooldownMs: 420 },
    );
    if (res.gestureEvent) lastEvent = res.gestureEvent;
  });
  assert.ok(lastEvent, 'Expected a swipe gesture event');
  assert.equal((lastEvent as { gesture: string }).gesture, 'Swipe right');
});

test('HandGestureService detects two-hand pinch scale ratio', () => {
  const svc = new HandGestureService();
  const makePinch = (cx: number, cy: number): NormalizedPoint[] => {
    const lm = makeOpenPalm(cx, cy);
    lm[4] = { x: cx - 0.02, y: cy - 0.08 };
    lm[8] = { x: cx - 0.01, y: cy - 0.08 };
    return lm;
  };
  svc.processHands(
    [
      { landmarks: makePinch(0.35, 0.5), handedness: 'Left', confidence: 0.9 },
      { landmarks: makePinch(0.65, 0.5), handedness: 'Right', confidence: 0.9 },
    ],
    1000,
    false,
    true,
  );
  const spread = svc.processHands(
    [
      { landmarks: makePinch(0.22, 0.5), handedness: 'Left', confidence: 0.9 },
      { landmarks: makePinch(0.78, 0.5), handedness: 'Right', confidence: 0.9 },
    ],
    1300,
    false,
    true,
    { cooldownMs: 220 },
  );
  assert.ok(spread.spatialManipulation);
  assert.ok((spread.spatialManipulation?.twoHandScaleDelta ?? 1) > 1.1);
});

test('Hologram model catalog and natural voice matching', () => {
  assert.ok(HOLOGRAM_PRESETS.length >= 10);
  assert.equal(matchHologramPreset('show me a human skeleton'), 'human_skeleton');
  assert.equal(matchHologramPreset('show the nervous system'), 'nervous_system');
  assert.equal(matchHologramPreset('solar system hologram'), 'solar_system');
  assert.equal(matchHologramPreset('atomic structure'), 'atom');
  assert.equal(matchHologramPreset('neural network model'), 'neural_network');
});

test('DiagramEngine converts rough freehand strokes into clean shapes and exports SVG', () => {
  const lineStroke = {
    id: 's1',
    type: 'freehand' as const,
    color: '#22D3EE',
    strokeWidth: 2,
    points: Array.from({ length: 8 }, (_, i) => ({ x: 0.1 + i * 0.08, y: 0.5 })),
  };
  assert.equal(convertFreehandToShape(lineStroke).type, 'line');

  const circlePts = Array.from({ length: 24 }, (_, i) => {
    const a = (i / 23) * Math.PI * 2;
    return { x: 0.5 + Math.cos(a) * 0.12, y: 0.5 + Math.sin(a) * 0.12 };
  });
  const circleStroke = {
    id: 's2',
    type: 'freehand' as const,
    color: '#8B5CF6',
    strokeWidth: 2,
    points: circlePts,
  };
  assert.equal(convertFreehandToShape(circleStroke).type, 'circle');

  const flowchart = createFlowchartTemplate();
  assert.equal(flowchart.length, 5);
  const mindMap = createMindMapTemplate();
  assert.ok(mindMap.length >= 6);
  const svg = exportDiagramToSvg(flowchart);
  assert.ok(svg.includes('<svg'));
  assert.ok(svg.includes('Process'));
});

test('GestureActionController enforces master permission switches honestly', () => {
  const event = {
    id: 'g1',
    gesture: 'Swipe right' as const,
    previousGesture: 'None' as const,
    handedness: 'Right' as const,
    confidence: 0.9,
    durationMs: 220,
    timestampIso: new Date().toISOString(),
  };
  const off = resolveGestureAction(event, {
    gestureActionsEnabled: false,
    youtubeGesturesEnabled: true,
    globalGestureControlEnabled: true,
  });
  assert.equal(off.handled, false);

  const yt = resolveGestureAction(event, {
    gestureActionsEnabled: true,
    youtubeGesturesEnabled: true,
    globalGestureControlEnabled: false,
  });
  assert.equal(yt.handled, true);
  assert.equal(yt.action?.type, 'media_seek');

  const win = resolveGestureAction(event, {
    gestureActionsEnabled: true,
    youtubeGesturesEnabled: false,
    globalGestureControlEnabled: true,
  });
  assert.equal(win.handled, true);
  assert.equal(win.action?.type, 'windows_bridge_request');
});

test('ObjectTrackingService answers find my phone / identify this queries', () => {
  const objects = [
    {
      id: 'o1',
      label: 'cell phone',
      confidence: 0.91,
      bbox: { x: 0.65, y: 0.5, width: 0.12, height: 0.18 },
      positionLabel: 'middle-right',
      relativeSize: 0.022,
      movementState: 'stationary' as const,
    },
  ];
  const ans = answerLocalObjectQuestion('find my phone', objects);
  assert.ok(ans?.includes('cell phone'));
  assert.ok(ans?.includes('middle-right'));

  const idAns = answerLocalObjectQuestion('identify this', objects);
  assert.ok(idAns?.includes('cell phone'));
});

test('VoiceCommandInterpreter recognizes hologram, air drawing, diagram, and object commands', () => {
  assert.equal(interpretVoiceControlCommand('Jarvis, show me a human skeleton').uiAction?.type, 'open_hologram');
  assert.equal(interpretVoiceControlCommand('explode it').uiAction?.type, 'control_hologram');
  assert.equal(interpretVoiceControlCommand('show the skull').uiAction?.type, 'control_hologram');
  assert.equal(interpretVoiceControlCommand('close hologram').uiAction?.type, 'close_hologram');
  assert.equal(interpretVoiceControlCommand('start air drawing').uiAction?.type, 'start_air_drawing');
  assert.equal(interpretVoiceControlCommand('create a flowchart').uiAction?.type, 'diagram_action');
  assert.equal(interpretVoiceControlCommand('convert this into a proper digital diagram').uiAction?.type, 'diagram_action');
  assert.equal(interpretVoiceControlCommand('find my phone').uiAction?.type, 'find_object');
  assert.equal(interpretVoiceControlCommand('pause the video').uiAction?.type, 'media_control');

  // New repair acceptance commands
  const bareHolo = interpretVoiceControlCommand('hologram');
  assert.equal(bareHolo.uiAction?.type, 'open_hologram');
  assert.equal(
    (bareHolo.uiAction as { type: 'open_hologram'; askWhatToVisualize?: boolean }).askWhatToVisualize,
    true,
  );
  assert.equal(interpretVoiceControlCommand('hide ribcage').uiAction?.type, 'control_hologram');
  assert.equal(
    (interpretVoiceControlCommand('hide ribcage').uiAction as { op?: string }).op,
    'hide_part',
  );
  assert.equal(
    (interpretVoiceControlCommand('show all parts').uiAction as { op?: string }).op,
    'show_all_parts',
  );
  assert.equal(
    (interpretVoiceControlCommand('connect these two objects').uiAction as { op?: string }).op,
    'connect_last_two',
  );
  assert.equal(
    (interpretVoiceControlCommand('undo that').uiAction as { op?: string }).op,
    'undo',
  );
  assert.equal(interpretVoiceControlCommand('turn on your vision').uiAction?.type, 'start_camera');
  assert.equal(interpretVoiceControlCommand('look around').uiAction?.type, 'start_camera');
});

test('SUPPORTED_24_GESTURES exports all 24 gestures and enforces confidence/disable filtering', () => {
  assert.equal(SUPPORTED_24_GESTURES.length, 24);
  const svc = new HandGestureService();
  // Low confidence should be filtered out
  const lowConf = svc.processHands(
    [{ landmarks: makeOpenPalm(0.5, 0.5), handedness: 'Right', confidence: 0.2 }],
    1000,
    false,
    true,
    { confidenceMin: 0.65 },
  );
  assert.equal(lowConf.gestureEvent, null);

  // Disabled gesture should suppress emission
  const svc2 = new HandGestureService();
  const disabledRes = svc2.processHands(
    [{ landmarks: makeOpenPalm(0.5, 0.5), handedness: 'Right', confidence: 0.95 }],
    1000,
    false,
    true,
    { disabledGestures: ['Open palm'] },
  );
  assert.notEqual(disabledRes.gestureEvent?.gesture, 'Open palm');
});

test('HandGestureService detects Release pinch, Double pinch, Two-hand close, and Two-hand rotation', () => {
  const makePinch = (cx: number, cy: number): NormalizedPoint[] => {
    const lm = makeOpenPalm(cx, cy);
    lm[4] = { x: cx - 0.015, y: cy - 0.08 };
    lm[8] = { x: cx - 0.01, y: cy - 0.08 };
    return lm;
  };

  // Pinch -> Release -> Pinch rapidly triggers Double pinch
  const svc = new HandGestureService();
  svc.processHands([{ landmarks: makePinch(0.5, 0.5), handedness: 'Right', confidence: 0.95 }], 1000, false, true, { cooldownMs: 120 });
  const rel = svc.processHands([{ landmarks: makeOpenPalm(0.5, 0.5), handedness: 'Right', confidence: 0.95 }], 1140, false, true, { cooldownMs: 120 });
  assert.equal(rel.spatialManipulation?.pinchReleased, true);

  const dbl = svc.processHands([{ landmarks: makePinch(0.5, 0.5), handedness: 'Right', confidence: 0.95 }], 1280, false, true, { cooldownMs: 120 });
  assert.equal(dbl.spatialManipulation?.isDoublePinch, true);

  // Two-hand close & rotation
  const two = new HandGestureService();
  two.processHands(
    [
      { landmarks: makePinch(0.25, 0.5), handedness: 'Left', confidence: 0.95 },
      { landmarks: makePinch(0.75, 0.5), handedness: 'Right', confidence: 0.95 },
    ],
    2000,
    false,
    true,
    { cooldownMs: 100 },
  );
  const rotatedClose = two.processHands(
    [
      { landmarks: makePinch(0.42, 0.62), handedness: 'Left', confidence: 0.95 },
      { landmarks: makePinch(0.58, 0.38), handedness: 'Right', confidence: 0.95 },
    ],
    2250,
    false,
    true,
    { cooldownMs: 100 },
  );
  assert.ok((rotatedClose.spatialManipulation?.twoHandScaleDelta ?? 1) < 0.9);
  assert.ok(Math.abs(rotatedClose.spatialManipulation?.twoHandRotationDeltaDeg ?? 0) > 10);
});

test('Hologram presets and diagram templates/connectors support repair requests', () => {
  assert.equal(matchHologramPreset('holographic brain'), 'nervous_system');
  assert.equal(matchHologramPreset('3D heart'), 'human_anatomy');
  assert.equal(matchHologramPreset('3D diagram'), 'math_graph');

  const graph = createGraphTemplate();
  assert.ok(graph.length >= 4);
  const sci = createScientificDiagramTemplate();
  assert.ok(sci.length >= 5);

  const connectedRes = connectLastTwoShapes(graph);
  assert.equal(connectedRes.connected, true);
  assert.equal(connectedRes.elements.length, graph.length + 1);
  assert.equal(connectedRes.elements[connectedRes.elements.length - 1].type, 'arrow');
});

test('permanentVoiceConfig locks single local voice with zero silent browser fallback and 0.85-1.5x speed', () => {
  assert.equal(DEFAULT_PERMANENT_VOICE_CONFIG.locked, true);
  assert.equal(DEFAULT_PERMANENT_VOICE_CONFIG.allowSilentBrowserFallback, false);
  assert.equal(DEFAULT_PERMANENT_VOICE_CONFIG.provider, 'native');
  assert.equal(DEFAULT_PERMANENT_VOICE_CONFIG.speed, PERMANENT_VOICE_DEFAULT_SPEED);
  assert.equal(clampSpeechSpeed(0.5), PERMANENT_VOICE_MIN_SPEED);
  assert.equal(clampSpeechSpeed(2.0), PERMANENT_VOICE_MAX_SPEED);
  assert.equal(clampSpeechSpeed(Number.NaN), PERMANENT_VOICE_DEFAULT_SPEED);
  assert.equal(clampSpeechSpeed(1.25), 1.25);
});
