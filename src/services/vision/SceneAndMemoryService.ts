import type {
  ColorShapeResult,
  DetectedObject,
  SceneSummary,
  SpatialRelation,
  TrackedFace,
  TrackedPose,
  VisualMemoryEntry,
} from '../../types/vision.ts';

/**
 * Generates grounded scene understanding and spatial relationships strictly from
 * real local detections (no fabricated objects or unsupported guesses).
 */
export function buildSceneSummary(params: {
  objects: DetectedObject[];
  colorShape: ColorShapeResult | null;
  faces: TrackedFace[];
  poses: TrackedPose[];
}): SceneSummary {
  const { objects, colorShape, faces, poses } = params;
  const labels = objects.map((o) => o.label.toLowerCase());

  const has = (terms: string[]) => labels.some((l) => terms.some((t) => l.includes(t)));

  let environmentHint = 'general scene';
  if (has(['laptop', 'keyboard', 'mouse', 'monitor', 'tv', 'book', 'cell phone'])) {
    environmentHint = 'workspace / desk area';
  } else if (has(['cup', 'bottle', 'bowl', 'spoon', 'fork', 'knife', 'refrigerator', 'microwave', 'oven', 'sink'])) {
    environmentHint = 'kitchen / dining area';
  } else if (has(['bed', 'pillow'])) {
    environmentHint = 'bedroom';
  } else if (has(['couch', 'sofa', 'potted plant', 'chair', 'dining table'])) {
    environmentHint = 'indoor living / study room';
  } else if (has(['car', 'bus', 'truck', 'bicycle', 'traffic light', 'bench', 'tree'])) {
    environmentHint = 'outdoor / street scene';
  } else if (colorShape?.brightnessLevel === 'bright' && objects.length === 0) {
    environmentHint = 'bright open view';
  } else if (colorShape?.brightnessLevel === 'dark') {
    environmentHint = 'low-light indoor view';
  }

  // Foreground vs background using relative bounding-box area heuristic
  const foregroundObjects: string[] = [];
  const backgroundObjects: string[] = [];
  for (const obj of objects) {
    if (obj.relativeSize >= 0.08) {
      foregroundObjects.push(obj.label);
    } else {
      backgroundObjects.push(obj.label);
    }
  }

  // Spatial relations among top detected objects
  const relations: SpatialRelation[] = [];
  const topObjects = objects.slice(0, 6);
  for (let i = 0; i < topObjects.length; i++) {
    for (let j = i + 1; j < topObjects.length; j++) {
      if (relations.length >= 6) break;
      const a = topObjects[i];
      const b = topObjects[j];
      const acx = a.bbox.x + a.bbox.width / 2;
      const acy = a.bbox.y + a.bbox.height / 2;
      const bcx = b.bbox.x + b.bbox.width / 2;
      const bcy = b.bbox.y + b.bbox.height / 2;
      const horizGap = Math.abs(acx - bcx);
      const vertGap = Math.abs(acy - bcy);
      const dist = Math.hypot(horizGap, vertGap);

      if (dist > 0.48) continue;

      const aBottom = a.bbox.y + a.bbox.height;
      const bTop = b.bbox.y;
      const bBottom = b.bbox.y + b.bbox.height;
      const aTop = a.bbox.y;
      const xOverlap =
        Math.min(a.bbox.x + a.bbox.width, b.bbox.x + b.bbox.width) -
        Math.max(a.bbox.x, b.bbox.x);

      if (xOverlap > 0.02 && Math.abs(aBottom - bTop) < 0.14 && acy < bcy) {
        relations.push({ subject: a.label, relation: 'on top of', object: b.label });
      } else if (xOverlap > 0.02 && Math.abs(bBottom - aTop) < 0.14 && bcy < acy) {
        relations.push({ subject: b.label, relation: 'on top of', object: a.label });
      } else if (a.relativeSize > b.relativeSize * 1.9 && xOverlap > 0) {
        relations.push({ subject: a.label, relation: 'in front of', object: b.label });
      } else if (b.relativeSize > a.relativeSize * 1.9 && xOverlap > 0) {
        relations.push({ subject: b.label, relation: 'behind', object: a.label });
      } else if (vertGap < 0.16 && horizGap < 0.34) {
        relations.push({ subject: a.label, relation: 'beside', object: b.label });
      } else if (dist < 0.28) {
        relations.push({ subject: a.label, relation: 'near', object: b.label });
      }
    }
  }

  const lighting = colorShape
    ? `${colorShape.brightnessLevel} lighting, ${colorShape.contrastLevel} contrast`
    : 'lighting not sampled yet';

  const parts: string[] = [];
  if (objects.length > 0) {
    const counts = new Map<string, number>();
    for (const o of objects) {
      counts.set(o.label, (counts.get(o.label) ?? 0) + 1);
    }
    const summaryList = [...counts.entries()]
      .slice(0, 6)
      .map(([name, n]) => (n > 1 ? `${n} ${name}s` : name))
      .join(', ');
    parts.push(`Visible objects: ${summaryList}.`);
  } else {
    parts.push('No common objects confidently detected in this frame.');
  }

  if (faces.length > 0) {
    parts.push(`${faces.length} face${faces.length > 1 ? 's' : ''} visible (${faces[0].headDirection}).`);
  }
  if (poses.length > 0) {
    parts.push(`Pose estimate: ${poses[0].activityEstimate.toLowerCase()}.`);
  }
  if (relations.length > 0) {
    parts.push(`${relations[0].subject} appears ${relations[0].relation} ${relations[0].object}.`);
  }
  if (colorShape?.dominantColors.length) {
    const colNames = colorShape.dominantColors.slice(0, 2).map((c) => c.name.toLowerCase()).join(' & ');
    parts.push(`Dominant tones: ${colNames}.`);
  }

  return {
    environmentHint,
    confidenceNote: 'Inferred locally from detected objects and frame lighting.',
    description: parts.join(' '),
    foregroundObjects: [...new Set(foregroundObjects)],
    backgroundObjects: [...new Set(backgroundObjects)],
    relations,
    lighting,
    analyzedAtIso: new Date().toISOString(),
  };
}

/**
 * In-memory temporary Visual Memory buffer.
 * Keeps only compact text summaries (never raw video or images) and never persists
 * anything permanently unless the user explicitly saves a summary to JARVIS Memory.
 */
class VisualMemoryServiceImpl {
  private readonly maxEntries = 20;
  private entries: VisualMemoryEntry[] = [];

  addEntry(entry: Omit<VisualMemoryEntry, 'id' | 'timestampIso'>): VisualMemoryEntry {
    const full: VisualMemoryEntry = {
      ...entry,
      id: `vmem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestampIso: new Date().toISOString(),
    };
    this.entries.unshift(full);
    if (this.entries.length > this.maxEntries) {
      // Keep pinned items first
      const pinned = this.entries.filter((e) => e.userPinned);
      const unpinned = this.entries.filter((e) => !e.userPinned);
      this.entries = [...pinned, ...unpinned].slice(0, this.maxEntries);
    }
    return full;
  }

  getEntries(): VisualMemoryEntry[] {
    return [...this.entries];
  }

  togglePin(id: string): void {
    this.entries = this.entries.map((e) =>
      e.id === id ? { ...e, userPinned: !e.userPinned } : e,
    );
  }

  clear(keepPinned = false): void {
    this.entries = keepPinned ? this.entries.filter((e) => e.userPinned) : [];
  }

  getContextBlockForPrompt(limit = 5): string {
    const recent = this.entries.slice(0, limit);
    if (recent.length === 0) return '';
    return recent
      .map((e) => {
        const t = e.timestampIso.slice(11, 19);
        const objs = e.objects.length > 0 ? ` [${e.objects.join(', ')}]` : '';
        return `- (${t}, ${e.source}) ${e.summary}${objs}`;
      })
      .join('\n');
  }
}

export const visualMemoryService = new VisualMemoryServiceImpl();
