import type { BoundingBox, DetectedObject, VisualChangeEvent } from '../../types/vision';

interface TrackEntry {
  trackId: string;
  label: string;
  bbox: BoundingBox;
  confidence: number;
  centerX: number;
  centerY: number;
  framesSeen: number;
  lastSeenMs: number;
  missingFrames: number;
  velocityDx: number;
  velocityDy: number;
}

function computeIoU(a: BoundingBox, b: BoundingBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const inter = interW * interH;
  if (inter === 0) return 0;
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

export function describePosition(bbox: BoundingBox): string {
  const cx = bbox.x + bbox.width / 2;
  const cy = bbox.y + bbox.height / 2;
  const horiz = cx < 0.36 ? 'left' : cx > 0.64 ? 'right' : 'center';
  const vert = cy < 0.35 ? 'top' : cy > 0.68 ? 'bottom' : 'middle';
  if (horiz === 'center' && vert === 'middle') return 'center';
  return `${vert}-${horiz}`;
}

function describeDirection(dx: number, dy: number): string {
  const mag = Math.hypot(dx, dy);
  if (mag < 0.018) return 'still';
  const parts: string[] = [];
  if (Math.abs(dx) >= 0.014) parts.push(dx > 0 ? 'right' : 'left');
  if (Math.abs(dy) >= 0.014) parts.push(dy > 0 ? 'down' : 'up');
  return parts.join('-') || 'moving';
}

/**
 * Persistent temporary-ID IoU + centroid object tracker.
 * Note: IDs are strictly session-scoped tracking handles, never permanent identities.
 */
export class ObjectTrackingService {
  private tracks = new Map<string, TrackEntry>();
  private nextId = 1;

  reset(): void {
    this.tracks.clear();
    this.nextId = 1;
  }

  update(
    rawDetections: DetectedObject[],
    timestampMs: number,
    stability = 0.65,
  ): {
    objects: DetectedObject[];
    disappeared: DetectedObject[];
    events: VisualChangeEvent[];
  } {
    const maxMissing = Math.max(3, Math.round(stability * 10));
    const events: VisualChangeEvent[] = [];
    const matchedTrackIds = new Set<string>();
    const results: DetectedObject[] = [];
    const nowIso = new Date().toISOString();

    for (const det of rawDetections) {
      const cx = det.bbox.x + det.bbox.width / 2;
      const cy = det.bbox.y + det.bbox.height / 2;
      let bestTrack: TrackEntry | null = null;
      let bestScore = 0;

      for (const track of this.tracks.values()) {
        if (matchedTrackIds.has(track.trackId)) continue;
        if (track.label !== det.label) continue;
        const iou = computeIoU(track.bbox, det.bbox);
        const dist = Math.hypot(track.centerX - cx, track.centerY - cy);
        const score = iou * 0.7 + Math.max(0, 1 - dist * 2.5) * 0.3;
        if ((iou > 0.12 || dist < 0.18) && score > bestScore) {
          bestScore = score;
          bestTrack = track;
        }
      }

      if (bestTrack) {
        matchedTrackIds.add(bestTrack.trackId);
        const dx = cx - bestTrack.centerX;
        const dy = cy - bestTrack.centerY;
        const alpha = 0.45;
        bestTrack.velocityDx = bestTrack.velocityDx * (1 - alpha) + dx * alpha;
        bestTrack.velocityDy = bestTrack.velocityDy * (1 - alpha) + dy * alpha;
        bestTrack.bbox = det.bbox;
        bestTrack.centerX = cx;
        bestTrack.centerY = cy;
        bestTrack.confidence = det.confidence;
        bestTrack.framesSeen += 1;
        bestTrack.lastSeenMs = timestampMs;
        bestTrack.missingFrames = 0;

        const speed = Math.hypot(bestTrack.velocityDx, bestTrack.velocityDy);
        const moving = speed >= 0.018;
        const direction = describeDirection(bestTrack.velocityDx, bestTrack.velocityDy);
        if (moving && bestTrack.framesSeen % 5 === 0) {
          events.push({
            id: `chg-mv-${bestTrack.trackId}-${timestampMs}`,
            kind: 'object_moved',
            summary: `${bestTrack.label} moving ${direction}`,
            severity: Math.min(1, speed * 8),
            timestampIso: nowIso,
          });
        }

        results.push({
          ...det,
          trackId: bestTrack.trackId,
          positionLabel: describePosition(det.bbox),
          relativeSize: Number((det.bbox.width * det.bbox.height).toFixed(3)),
          movementState: moving ? 'moving' : 'stationary',
          movementDirection: direction,
          velocity: {
            dx: Number(bestTrack.velocityDx.toFixed(4)),
            dy: Number(bestTrack.velocityDy.toFixed(4)),
          },
          lastSeenMs: timestampMs,
          framesSeen: bestTrack.framesSeen,
        });
      } else {
        const trackId = `tmp-${this.nextId++}`;
        const entry: TrackEntry = {
          trackId,
          label: det.label,
          bbox: det.bbox,
          confidence: det.confidence,
          centerX: cx,
          centerY: cy,
          framesSeen: 1,
          lastSeenMs: timestampMs,
          missingFrames: 0,
          velocityDx: 0,
          velocityDy: 0,
        };
        this.tracks.set(trackId, entry);
        matchedTrackIds.add(trackId);

        events.push({
          id: `chg-in-${trackId}-${timestampMs}`,
          kind: 'object_entered',
          summary: `${det.label} entered frame (${describePosition(det.bbox)})`,
          severity: 0.45,
          timestampIso: nowIso,
        });

        results.push({
          ...det,
          trackId,
          positionLabel: describePosition(det.bbox),
          relativeSize: Number((det.bbox.width * det.bbox.height).toFixed(3)),
          movementState: 'new',
          movementDirection: 'still',
          velocity: { dx: 0, dy: 0 },
          lastSeenMs: timestampMs,
          framesSeen: 1,
        });
      }
    }

    const disappeared: DetectedObject[] = [];
    for (const [id, track] of this.tracks.entries()) {
      if (matchedTrackIds.has(id)) continue;
      track.missingFrames += 1;
      if (track.missingFrames >= maxMissing) {
        this.tracks.delete(id);
        events.push({
          id: `chg-out-${id}-${timestampMs}`,
          kind: 'object_left',
          summary: `${track.label} left the frame`,
          severity: 0.4,
          timestampIso: nowIso,
        });
      } else {
        disappeared.push({
          id: `gone-${id}`,
          trackId: id,
          label: track.label,
          confidence: track.confidence,
          bbox: track.bbox,
          positionLabel: describePosition(track.bbox),
          relativeSize: Number((track.bbox.width * track.bbox.height).toFixed(3)),
          movementState: 'disappeared',
          movementDirection: 'unknown',
          lastSeenMs: track.lastSeenMs,
          framesSeen: track.framesSeen,
        });
      }
    }

    return { objects: results, disappeared, events };
  }
}

/**
 * Answers structured local object questions using real tracked detections.
 * Expresses uncertainty whenever detection confidence is low or unavailable.
 */
export function answerLocalObjectQuestion(
  question: string,
  objects: DetectedObject[],
): string | null {
  const q = question.toLowerCase().trim();
  if (objects.length === 0) {
    if (/\b(where|how many|biggest|largest|moving|see|laptop|phone|bottle)\b/.test(q)) {
      return 'No objects are currently detected by the local object detector. Make sure the camera is active and well lit, or ask me to analyse a snapshot with OpenRouter Vision.';
    }
    return null;
  }

  // "How many X"
  const countMatch = q.match(/how many ([a-z ]+?)(?:\s+can|\s+do|\s+are|\?|$)/);
  if (countMatch) {
    const rawTarget = countMatch[1].trim().replace(/s$/, '');
    const hits = objects.filter((o) => o.label.toLowerCase().includes(rawTarget));
    if (hits.length === 0) {
      return `I currently do not detect any "${rawTarget}" in the frame (detected: ${Array.from(new Set(objects.map((o) => o.label))).join(', ')}).`;
    }
    const minConf = Math.round(Math.min(...hits.map((h) => h.confidence)) * 100);
    return `I detect ${hits.length} ${hits.length === 1 ? rawTarget : `${rawTarget}s`} locally (lowest confidence ${minConf}%).`;
  }

  // "Where is my X" / "Where did I put my X" / "Find my X"
  const whereMatch = q.match(/(?:where (?:is|are|did i put)|find|locate)\s+(?:my |the |a )?([a-z ]+?)(?:\?|$)/);
  if (whereMatch) {
    const target = whereMatch[1].trim().replace(/s$/, '');
    const alias = target === 'phone' ? 'cell phone' : target === 'mug' ? 'cup' : target;
    const found = objects.find((o) => {
      const label = o.label.toLowerCase();
      return label.includes(target) || label.includes(alias);
    });
    if (!found) {
      return `I cannot locate a "${target}" right now from local detection. Try showing it clearly or running a cloud frame snapshot.`;
    }
    return `A ${found.label} appears in the ${found.positionLabel} area (${Math.round(found.confidence * 100)}% confidence, ${found.movementState ?? 'detected'}).`;
  }

  // "Identify this" / "What am I holding"
  if (/\b(identify this|what is this|what am i holding)\b/.test(q)) {
    const foreground = [...objects].sort((a, b) => b.relativeSize - a.relativeSize);
    const primary = foreground.find((o) => o.label.toLowerCase() !== 'person') ?? foreground[0];
    if (primary) {
      return `The most prominent visible object is a ${primary.label} at ${primary.positionLabel} (${Math.round(primary.confidence * 100)}% confidence). For finer detail or exact brand/text, I can analyse a snapshot with Vision Brain.`;
    }
  }

  // "Which object is moving"
  if (/\b(which|what).*(moving|moved)\b/.test(q)) {
    const moving = objects.filter((o) => o.movementState === 'moving');
    if (moving.length === 0) return 'All currently tracked objects appear stationary.';
    return `Moving right now: ${moving.map((m) => `${m.label} (${m.movementDirection})`).join(', ')}.`;
  }

  // "Biggest / largest object"
  if (/\b(biggest|largest)\b/.test(q)) {
    const sorted = [...objects].sort((a, b) => b.relativeSize - a.relativeSize);
    const top = sorted[0];
    return `The largest visible detection is "${top.label}" covering roughly ${Math.round(top.relativeSize * 100)}% of the frame (${top.positionLabel}, ${Math.round(top.confidence * 100)}% confidence).`;
  }

  // "Is there a X"
  const existsMatch = q.match(/is there (?:a |an )?([a-z ]+?)(?: on| in| near|\?|$)/);
  if (existsMatch) {
    const target = existsMatch[1].trim();
    const found = objects.find((o) => o.label.toLowerCase().includes(target));
    if (!found) return `I do not currently detect a ${target} in local detections.`;
    return `Yes, I detect a ${found.label} at ${found.positionLabel} (${Math.round(found.confidence * 100)}% confidence).`;
  }

  return null;
}
