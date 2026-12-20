/**
 * Phase 6 — Custom Gesture Recording & Dynamic Time Warping (DTW) Template Matching.
 *
 * - Normalizes every 21-landmark frame relative to wrist (0) and palm size (0→9)
 *   so recognition is translation- and scale-invariant.
 * - Uses DTW sequence alignment with a strict confidence threshold to avoid false positives.
 */

import type { Point3D } from './gestureEngine.ts';

export interface CustomGestureTemplate {
  id: string;
  name: string;
  actionId: string;
  threshold: number; // default 0.72
  sequence: number[][]; // T x 63 normalized landmark vectors
  createdAtIso: string;
}

export function normalizeLandmarkFrame(landmarks: Point3D[]): number[] {
  if (landmarks.length < 21) return [];
  const wrist = landmarks[0];
  const palmSize = Math.max(
    1e-4,
    Math.hypot(
      landmarks[9].x - wrist.x,
      landmarks[9].y - wrist.y,
      (landmarks[9].z ?? 0) - (wrist.z ?? 0),
    ),
  );
  const out: number[] = [];
  for (let i = 0; i < 21; i += 1) {
    out.push((landmarks[i].x - wrist.x) / palmSize);
    out.push((landmarks[i].y - wrist.y) / palmSize);
    out.push(((landmarks[i].z ?? 0) - (wrist.z ?? 0)) / palmSize);
  }
  return out;
}

export function normalizeSequence(frames: Point3D[][]): number[][] {
  return frames.map(normalizeLandmarkFrame).filter((v) => v.length === 63);
}

function frameDistance(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum / a.length);
}

/**
 * Computes normalized DTW distance and converts it into a 0..1 similarity score.
 */
export function dtwSimilarity(seqA: number[][], seqB: number[][]): { distance: number; confidence: number } {
  const n = seqA.length;
  const m = seqB.length;
  if (n === 0 || m === 0) return { distance: Infinity, confidence: 0 };

  const dp: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(Infinity));
  dp[0][0] = 0;

  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      const cost = frameDistance(seqA[i - 1], seqB[j - 1]);
      const minPrev = Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
      dp[i][j] = cost + minPrev;
    }
  }

  const avgDist = dp[n][m] / (n + m);
  // Map distance smoothly to 0..1 confidence: 0.0 -> 1.0, 0.25 -> ~0.60, 0.5 -> ~0.37
  const confidence = Math.exp(-avgDist * 2.1);
  return { distance: avgDist, confidence };
}

export function matchCustomGesture(
  candidateFrames: Point3D[][],
  templates: CustomGestureTemplate[],
): { matched: boolean; templateId: string | null; name: string | null; actionId: string | null; confidence: number } {
  const cand = normalizeSequence(candidateFrames);
  if (cand.length < 3 || templates.length === 0) {
    return { matched: false, templateId: null, name: null, actionId: null, confidence: 0 };
  }

  let best: { tpl: CustomGestureTemplate; confidence: number } | null = null;
  for (const tpl of templates) {
    const { confidence } = dtwSimilarity(cand, tpl.sequence);
    if (!best || confidence > best.confidence) {
      best = { tpl, confidence };
    }
  }

  if (best && best.confidence >= best.tpl.threshold) {
    return {
      matched: true,
      templateId: best.tpl.id,
      name: best.tpl.name,
      actionId: best.tpl.actionId,
      confidence: best.confidence,
    };
  }
  return {
    matched: false,
    templateId: null,
    name: null,
    actionId: null,
    confidence: best?.confidence ?? 0,
  };
}
