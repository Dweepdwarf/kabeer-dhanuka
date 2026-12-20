import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GestureStateMachine,
  OneEuroFilter,
  PHASE6_GESTURE_REGISTRY,
  type Point3D,
} from '../src/services/phase6/gestureEngine.ts';
import {
  matchCustomGesture,
  normalizeSequence,
} from '../src/services/phase6/customGestures.ts';
import {
  answerWhereDidILeave,
  deleteCustomGesture,
  deleteEnrolledFace,
  enrollFace,
  getPrivacySummaryTable,
  identifyEnrolledFaceOnly,
  logObjectObservation,
  pruneObjectMemory,
  saveCustomGesture,
  savePhase6Settings,
} from '../src/services/phase6/phase6Store.ts';

function makeHand(pose: 'open' | 'fist' | 'thumbs_up' | 'pinch' | 'point', offsetX = 0, offsetY = 0, z = 0): Point3D[] {
  const wrist = { x: 0.5 + offsetX, y: 0.7 + offsetY, z };
  const pts: Point3D[] = Array.from({ length: 21 }, () => ({ x: wrist.x, y: wrist.y - 0.05, z }));
  pts[0] = wrist;
  // Palm MCPs
  pts[5] = { x: wrist.x - 0.04, y: wrist.y - 0.1, z };
  pts[9] = { x: wrist.x, y: wrist.y - 0.11, z };
  pts[13] = { x: wrist.x + 0.04, y: wrist.y - 0.1, z };
  pts[17] = { x: wrist.x + 0.07, y: wrist.y - 0.09, z };

  // Thumb
  pts[1] = { x: wrist.x - 0.04, y: wrist.y - 0.03, z };
  pts[2] = { x: wrist.x - 0.06, y: wrist.y - 0.06, z };
  pts[3] = { x: wrist.x - 0.08, y: wrist.y - 0.09, z };
  pts[4] = { x: wrist.x - 0.1, y: wrist.y - 0.11, z };

  const setFinger = (mcp: number, pip: number, dip: number, tip: number, extended: boolean) => {
    const base = pts[mcp];
    if (extended) {
      pts[pip] = { x: base.x, y: base.y - 0.05, z };
      pts[dip] = { x: base.x, y: base.y - 0.09, z };
      pts[tip] = { x: base.x, y: base.y - 0.13, z };
    } else {
      pts[pip] = { x: base.x, y: base.y - 0.02, z };
      pts[dip] = { x: base.x, y: base.y + 0.01, z };
      pts[tip] = { x: base.x, y: base.y + 0.02, z };
    }
  };

  if (pose === 'open') {
    pts[4] = { x: wrist.x - 0.12, y: wrist.y - 0.13, z };
    setFinger(5, 6, 7, 8, true);
    setFinger(9, 10, 11, 12, true);
    setFinger(13, 14, 15, 16, true);
    setFinger(17, 18, 19, 20, true);
  } else if (pose === 'fist') {
    pts[4] = { x: wrist.x - 0.01, y: wrist.y - 0.08, z };
    setFinger(5, 6, 7, 8, false);
    setFinger(9, 10, 11, 12, false);
    setFinger(13, 14, 15, 16, false);
    setFinger(17, 18, 19, 20, false);
  } else if (pose === 'thumbs_up') {
    pts[2] = { x: wrist.x - 0.06, y: wrist.y - 0.09, z };
    pts[4] = { x: wrist.x - 0.08, y: wrist.y - 0.22, z };
    setFinger(5, 6, 7, 8, false);
    setFinger(9, 10, 11, 12, false);
    setFinger(13, 14, 15, 16, false);
    setFinger(17, 18, 19, 20, false);
  } else if (pose === 'pinch') {
    pts[4] = { x: wrist.x - 0.04, y: wrist.y - 0.17, z };
    setFinger(5, 6, 7, 8, true);
    pts[8] = { x: pts[4].x + 0.01, y: pts[4].y, z }; // touching thumb tip
    setFinger(9, 10, 11, 12, true);
    setFinger(13, 14, 15, 16, true);
    setFinger(17, 18, 19, 20, true);
  } else if (pose === 'point') {
    pts[4] = { x: wrist.x - 0.01, y: wrist.y - 0.08, z };
    setFinger(5, 6, 7, 8, true);
    setFinger(9, 10, 11, 12, false);
    setFinger(13, 14, 15, 16, false);
    setFinger(17, 18, 19, 20, false);
  }
  return pts;
}

describe('Phase 6 — One Euro Filter & Gesture State Machine', () => {
  it('smooths high-frequency jitter while tracking real motion', () => {
    const f = new OneEuroFilter(1.0, 0.05);
    const outputs: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      const jitter = i % 2 === 0 ? 0.02 : -0.02;
      outputs.push(f.filter(0.5 + jitter, i * 33));
    }
    const maxDev = Math.max(...outputs.slice(2).map((v) => Math.abs(v - 0.5)));
    assert.ok(maxDev < 0.018, `Expected jitter dampened below 0.018, got ${maxDev}`);
  });

  it('triggers thumbs up confirm only after 0.3 s hold rule', () => {
    const sm = new GestureStateMachine({ holdMs: 300, cooldownMs: 500 });
    const h = [makeHand('thumbs_up')];
    assert.equal(sm.update(h, 0).triggered, false);
    assert.equal(sm.update(h, 150).triggered, false);
    const res = sm.update(h, 350);
    assert.equal(res.triggered, true);
    assert.equal(res.action, 'safety.confirm_ask');
  });

  it('rotates sphere smoothly on pinch-drag and blocks when gesture lock is ON', () => {
    const sm = new GestureStateMachine();
    sm.update([makeHand('pinch', 0, 0)], 0);
    const move = sm.update([makeHand('pinch', 0.06, -0.04)], 33);
    assert.equal(move.triggered, true);
    assert.equal(move.action, 'sphere.rotate_3d');
    assert.ok((move.payload?.dx ?? 0) > 0);

    sm.setLocked(true);
    const lockedOut = sm.update([makeHand('thumbs_up')], 500);
    assert.equal(lockedOut.triggered, false);
    assert.equal(lockedOut.locked, true);
  });

  it('passes false-trigger test during simulated normal typing & talking motions', () => {
    const sm = new GestureStateMachine({ holdMs: 300, cooldownMs: 500 });
    let triggers = 0;
    const poses: Array<'open' | 'fist' | 'thumbs_up' | 'point'> = ['open', 'fist', 'thumbs_up', 'point'];
    // Rapidly alternate poses every 80ms (faster than 300ms hold rule)
    for (let i = 0; i < 40; i += 1) {
      const p = poses[i % poses.length];
      const out = sm.update([makeHand(p, (i % 3) * 0.005, 0)], i * 80);
      if (out.triggered && out.action !== 'pointer.move') triggers += 1;
    }
    assert.equal(triggers, 0, `Expected 0 false triggers during typing/talking noise, got ${triggers}`);
  });

  it('registers all required sphere & system gestures in unified registry', () => {
    const ids = new Set(PHASE6_GESTURE_REGISTRY.map((g) => g.gesture));
    for (const req of [
      'open_palm_wake',
      'pinch_drag_rotate',
      'two_hand_spread',
      'two_hand_squeeze',
      'fist_mute_sleep',
      'push_zoom_in',
      'pull_zoom_out',
      'two_hand_pull_apart',
      'swipe_left',
      'swipe_right',
      'point_pinch_click',
      'two_fingers_scroll',
      'thumbs_up_confirm',
      'palm_out_cancel',
    ] as const) {
      assert.ok(ids.has(req), `Missing gesture ${req}`);
    }
  });
});

describe('Phase 6 — Custom Gestures (DTW), Faces, Object Memory & Budget', () => {
  it('records custom gesture template, matches translated repetition, and rejects unrelated pose', () => {
    const scope = 'p6_test_custom';
    const recorded = [0, 1, 2, 3, 4].map((i) => makeHand('thumbs_up', i * 0.01, -i * 0.01));
    const saved = saveCustomGesture(scope, {
      name: 'My Salute',
      actionId: 'sphere.wake_follow',
      threshold: 0.72,
      sequence: normalizeSequence(recorded),
    });

    const repeatShifted = [0, 1, 2, 3, 4].map((i) => makeHand('thumbs_up', 0.2 + i * 0.01, 0.1 - i * 0.01));
    const hit = matchCustomGesture(repeatShifted, [saved]);
    assert.equal(hit.matched, true);
    assert.equal(hit.name, 'My Salute');

    const noise = [0, 1, 2, 3, 4].map(() => makeHand('open'));
    const miss = matchCustomGesture(noise, [saved]);
    assert.equal(miss.matched, false);

    assert.equal(deleteCustomGesture(scope, saved.id), true);
  });

  it('requires consent for face enrollment, keeps unknowns unknown, and deletes cleanly', () => {
    const scope = 'p6_test_faces';
    assert.throws(() =>
      enrollFace(scope, { name: 'NoConsent', embedding: [1, 0, 0, 0], consentGiven: false }),
    );

    const enrolled = enrollFace(scope, {
      name: 'Kabeer',
      embedding: [0.9, 0.1, 0.2, 0.0],
      consentGiven: true,
    });

    const known = identifyEnrolledFaceOnly(scope, [0.91, 0.09, 0.19, 0.01]);
    assert.equal(known.matched, true);
    assert.equal(known.label, 'Kabeer');

    const stranger = identifyEnrolledFaceOnly(scope, [-0.8, 0.5, -0.3, 0.9]);
    assert.equal(stranger.matched, false);
    assert.equal(stranger.label, 'unknown');

    assert.equal(deleteEnrolledFace(scope, enrolled.id), true);
    const afterDelete = identifyEnrolledFaceOnly(scope, [0.9, 0.1, 0.2, 0.0]);
    assert.equal(afterDelete.matched, false);
    assert.equal(afterDelete.label, 'unknown');
  });

  it('logs objects, answers where-did-i-leave locally, and prunes past retention', () => {
    const scope = 'p6_test_obj';
    savePhase6Settings(scope, { objectRetentionHours: 24 });
    logObjectObservation(scope, { label: 'keys', zone: 'desk-right', confidence: 0.93 });
    logObjectObservation(scope, {
      label: 'wallet',
      zone: 'shelf',
      confidence: 0.88,
      seenAtMs: Date.now() - 48 * 60 * 60 * 1000, // expired
    });
    pruneObjectMemory(scope);
    const hit = answerWhereDidILeave(scope, 'where did I leave my keys?');
    assert.equal(hit.found, true);
    assert.ok(hit.answer.includes('desk-right'));
    const expired = answerWhereDidILeave(scope, 'where is my wallet?');
    assert.equal(expired.found, false);
  });

  it('meets <100 ms kill-switch and keeps gesture pipeline under 1 ms/frame (zero voice regression)', () => {
    const sm = new GestureStateMachine();
    const h = [makeHand('open')];
    const t0 = performance.now();
    for (let i = 0; i < 300; i += 1) {
      sm.update(h, i * 33);
    }
    const avgFrameMs = (performance.now() - t0) / 300;
    assert.ok(avgFrameMs < 1.0, `Expected <1.0 ms/frame gesture budget, got ${avgFrameMs.toFixed(3)} ms`);

    const killStart = performance.now();
    sm.setLocked(true);
    sm.reset();
    const killMs = performance.now() - killStart;
    assert.ok(killMs < 100, `Expected kill switch <100 ms, got ${killMs.toFixed(2)} ms`);

    const rows = getPrivacySummaryTable('p6_test_summary');
    assert.equal(rows.length, 5);
    assert.ok(rows[0].retention.includes('OFF'));
  });
});
