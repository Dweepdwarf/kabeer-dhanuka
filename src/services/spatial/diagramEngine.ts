/**
 * Editable Air Drawing & Digital Diagram Engine.
 * All coordinates are normalized 0..1 so diagrams scale cleanly across screens
 * and convert seamlessly to SVG or JSON.
 */

export type DiagramElementType =
  | 'freehand'
  | 'line'
  | 'arrow'
  | 'circle'
  | 'rectangle'
  | 'text';

export interface DiagramPoint {
  x: number; // 0..1
  y: number; // 0..1
}

export interface DiagramElement {
  id: string;
  type: DiagramElementType;
  color: string;
  strokeWidth: number;
  points?: DiagramPoint[]; // freehand
  x?: number; // shape origin or circle center
  y?: number;
  width?: number; // rectangle width or x2 for line/arrow
  height?: number; // rectangle height or y2 for line/arrow
  radius?: number; // circle radius
  x2?: number; // line / arrow endpoint
  y2?: number;
  text?: string;
}

let elementSeq = 1;
export function nextDiagramId(prefix = 'el'): string {
  return `${prefix}-${Date.now().toString(36)}-${elementSeq++}`;
}

export function createShapeElement(
  type: Exclude<DiagramElementType, 'freehand'>,
  opts?: {
    x?: number;
    y?: number;
    color?: string;
    text?: string;
    width?: number;
    height?: number;
    radius?: number;
    x2?: number;
    y2?: number;
  },
): DiagramElement {
  const x = opts?.x ?? 0.5;
  const y = opts?.y ?? 0.5;
  const color = opts?.color ?? '#22D3EE';
  if (type === 'circle') {
    return { id: nextDiagramId('cir'), type, x, y, radius: opts?.radius ?? 0.08, color, strokeWidth: 2.5 };
  }
  if (type === 'rectangle') {
    const w = opts?.width ?? 0.2;
    const h = opts?.height ?? 0.12;
    return { id: nextDiagramId('rect'), type, x: x - w / 2, y: y - h / 2, width: w, height: h, color, strokeWidth: 2.5, text: opts?.text };
  }
  if (type === 'arrow' || type === 'line') {
    return {
      id: nextDiagramId(type),
      type,
      x: opts?.x ?? 0.35,
      y: opts?.y ?? 0.5,
      x2: opts?.x2 ?? 0.65,
      y2: opts?.y2 ?? 0.5,
      color,
      strokeWidth: 2.5,
    };
  }
  return {
    id: nextDiagramId('txt'),
    type: 'text',
    x,
    y,
    text: opts?.text ?? 'Note',
    color: opts?.color ?? '#F2F2F5',
    strokeWidth: 1,
  };
}

export function createFlowchartTemplate(): DiagramElement[] {
  const start = createShapeElement('rectangle', { x: 0.5, y: 0.2, width: 0.22, height: 0.1, color: '#8B5CF6', text: 'Input' });
  const a1 = createShapeElement('arrow', { x: 0.5, y: 0.25, x2: 0.5, y2: 0.38, color: '#C4B5FD' });
  const process = createShapeElement('rectangle', { x: 0.5, y: 0.44, width: 0.26, height: 0.12, color: '#22D3EE', text: 'Process' });
  const a2 = createShapeElement('arrow', { x: 0.5, y: 0.5, x2: 0.5, y2: 0.63, color: '#67E8F9' });
  const out = createShapeElement('rectangle', { x: 0.5, y: 0.7, width: 0.22, height: 0.1, color: '#3B82F6', text: 'Output' });
  return [start, a1, process, a2, out];
}

export function createMindMapTemplate(): DiagramElement[] {
  const center = createShapeElement('circle', { x: 0.5, y: 0.5, radius: 0.08, color: '#8B5CF6' });
  const centerText = createShapeElement('text', { x: 0.5, y: 0.5, text: 'Core Idea', color: '#F2F2F5' });
  const branches = [
    { x: 0.22, y: 0.28, label: 'Concept A', color: '#22D3EE' },
    { x: 0.78, y: 0.28, label: 'Concept B', color: '#3B82F6' },
    { x: 0.22, y: 0.72, label: 'Concept C', color: '#EF4444' },
    { x: 0.78, y: 0.72, label: 'Concept D', color: '#A78BFA' },
  ];
  const extras: DiagramElement[] = [];
  for (const b of branches) {
    extras.push(createShapeElement('arrow', { x: 0.5, y: 0.5, x2: b.x, y2: b.y, color: b.color }));
    extras.push(createShapeElement('rectangle', { x: b.x, y: b.y, width: 0.16, height: 0.09, color: b.color, text: b.label }));
  }
  return [center, centerText, ...extras];
}

export function createGraphTemplate(): DiagramElement[] {
  const xAxis = createShapeElement('arrow', { x: 0.16, y: 0.78, x2: 0.86, y2: 0.78, color: '#94A3B8' });
  const yAxis = createShapeElement('arrow', { x: 0.16, y: 0.78, x2: 0.16, y2: 0.16, color: '#94A3B8' });
  const curve: DiagramElement = {
    id: nextDiagramId('curve'),
    type: 'freehand',
    color: '#22D3EE',
    strokeWidth: 3,
    points: [
      { x: 0.18, y: 0.72 },
      { x: 0.3, y: 0.56 },
      { x: 0.44, y: 0.48 },
      { x: 0.58, y: 0.34 },
      { x: 0.72, y: 0.28 },
      { x: 0.82, y: 0.2 },
    ],
  };
  const xLabel = createShapeElement('text', { x: 0.84, y: 0.84, text: 'Time (t)', color: '#C4B5FD' });
  const yLabel = createShapeElement('text', { x: 0.16, y: 0.12, text: 'Value (y)', color: '#C4B5FD' });
  return [xAxis, yAxis, curve, xLabel, yLabel];
}

export function createScientificDiagramTemplate(): DiagramElement[] {
  const cell = createShapeElement('circle', { x: 0.5, y: 0.5, radius: 0.22, color: '#8B5CF6' });
  const nucleus = createShapeElement('circle', { x: 0.5, y: 0.5, radius: 0.08, color: '#EF4444' });
  const lblNuc = createShapeElement('text', { x: 0.5, y: 0.5, text: 'Nucleus', color: '#F2F2F5' });
  const lblMem = createShapeElement('text', { x: 0.5, y: 0.23, text: 'Membrane', color: '#22D3EE' });
  const ptr = createShapeElement('arrow', { x: 0.76, y: 0.36, x2: 0.62, y2: 0.46, color: '#67E8F9' });
  const org = createShapeElement('text', { x: 0.83, y: 0.34, text: 'Cytoplasm', color: '#67E8F9' });
  return [cell, nucleus, lblNuc, lblMem, ptr, org];
}

function getElementCenter(el: DiagramElement): { x: number; y: number } {
  if (el.type === 'circle') return { x: el.x ?? 0.5, y: el.y ?? 0.5 };
  if (el.type === 'rectangle') {
    return { x: (el.x ?? 0.4) + (el.width ?? 0.2) / 2, y: (el.y ?? 0.4) + (el.height ?? 0.12) / 2 };
  }
  if (el.type === 'text') return { x: el.x ?? 0.5, y: el.y ?? 0.5 };
  if ((el.type === 'line' || el.type === 'arrow') && el.x2 !== undefined && el.y2 !== undefined) {
    return { x: ((el.x ?? 0.3) + el.x2) / 2, y: ((el.y ?? 0.5) + el.y2) / 2 };
  }
  if (el.points && el.points.length > 0) {
    const sx = el.points.reduce((a, p) => a + p.x, 0) / el.points.length;
    const sy = el.points.reduce((a, p) => a + p.y, 0) / el.points.length;
    return { x: sx, y: sy };
  }
  return { x: 0.5, y: 0.5 };
}

/** Connects the last two drawable shapes (circles/rectangles/text) with an arrow. */
export function connectLastTwoShapes(elements: DiagramElement[]): {
  elements: DiagramElement[];
  connected: boolean;
} {
  const shapes = elements.filter((el) => el.type === 'circle' || el.type === 'rectangle' || el.type === 'text');
  if (shapes.length < 2) {
    return { elements, connected: false };
  }
  const from = getElementCenter(shapes[shapes.length - 2]);
  const to = getElementCenter(shapes[shapes.length - 1]);
  const arrow = createShapeElement('arrow', {
    x: from.x,
    y: from.y,
    x2: to.x,
    y2: to.y,
    color: '#C4B5FD',
  });
  return { elements: [...elements, arrow], connected: true };
}

/**
 * Geometric heuristic that converts a rough freehand stroke into a clean digital
 * primitive (line, circle, or rectangle) when confidence is high enough.
 */
export function convertFreehandToShape(el: DiagramElement): DiagramElement {
  if (el.type !== 'freehand' || !el.points || el.points.length < 4) return el;
  const pts = el.points;
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  let pathLen = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) pathLen += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
  }
  const w = Math.max(0.01, maxX - minX);
  const h = Math.max(0.01, maxY - minY);
  const start = pts[0];
  const end = pts[pts.length - 1];
  const directDist = Math.hypot(end.x - start.x, end.y - start.y);
  const diag = Math.hypot(w, h);

  // Straight line check
  if (pathLen > 0.04 && directDist / pathLen >= 0.84) {
    return {
      id: el.id,
      type: 'line',
      x: start.x,
      y: start.y,
      x2: end.x,
      y2: end.y,
      color: el.color,
      strokeWidth: el.strokeWidth,
    };
  }

  // Closed shape checks (circle vs rectangle)
  const isClosed = directDist <= Math.max(0.08, diag * 0.42);
  if (isClosed && w > 0.03 && h > 0.03) {
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const avgR = (w + h) / 4;
    let radialVar = 0;
    for (const p of pts) {
      const r = Math.hypot(p.x - cx, p.y - cy);
      radialVar += Math.abs(r - avgR);
    }
    const normVar = radialVar / pts.length / Math.max(0.01, avgR);
    const aspect = Math.min(w, h) / Math.max(w, h);

    if (normVar < 0.28 && aspect > 0.58) {
      return {
        id: el.id,
        type: 'circle',
        x: cx,
        y: cy,
        radius: avgR,
        color: el.color,
        strokeWidth: el.strokeWidth,
      };
    }

    return {
      id: el.id,
      type: 'rectangle',
      x: minX,
      y: minY,
      width: w,
      height: h,
      color: el.color,
      strokeWidth: el.strokeWidth,
    };
  }

  return el;
}

export function convertAllFreehandToDigital(elements: DiagramElement[]): {
  elements: DiagramElement[];
  convertedCount: number;
} {
  let convertedCount = 0;
  const next = elements.map((el) => {
    if (el.type !== 'freehand') return el;
    const converted = convertFreehandToShape(el);
    if (converted.type !== 'freehand') convertedCount++;
    return converted;
  });
  return { elements: next, convertedCount };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function exportDiagramToSvg(
  elements: DiagramElement[],
  width = 1280,
  height = 720,
): string {
  const body = elements
    .map((el) => {
      if (el.type === 'freehand' && el.points && el.points.length > 1) {
        const d = el.points
          .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(p.x * width).toFixed(1)} ${(p.y * height).toFixed(1)}`)
          .join(' ');
        return `<path d="${d}" fill="none" stroke="${escapeXml(el.color)}" stroke-width="${el.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" />`;
      }
      if (el.type === 'circle') {
        const r = (el.radius ?? 0.08) * Math.min(width, height);
        return `<circle cx="${((el.x ?? 0.5) * width).toFixed(1)}" cy="${((el.y ?? 0.5) * height).toFixed(1)}" r="${r.toFixed(1)}" fill="none" stroke="${escapeXml(el.color)}" stroke-width="${el.strokeWidth}" />`;
      }
      if (el.type === 'rectangle') {
        const x = (el.x ?? 0.4) * width;
        const y = (el.y ?? 0.4) * height;
        const w = (el.width ?? 0.2) * width;
        const h = (el.height ?? 0.12) * height;
        const label = el.text
          ? `<text x="${(x + w / 2).toFixed(1)}" y="${(y + h / 2 + 5).toFixed(1)}" fill="#F2F2F5" font-size="16" font-family="sans-serif" text-anchor="middle">${escapeXml(el.text)}</text>`
          : '';
        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="8" fill="#12121A" fill-opacity="0.7" stroke="${escapeXml(el.color)}" stroke-width="${el.strokeWidth}" />${label}`;
      }
      if (el.type === 'line' || el.type === 'arrow') {
        const x1 = (el.x ?? 0.3) * width;
        const y1 = (el.y ?? 0.5) * height;
        const x2 = (el.x2 ?? 0.7) * width;
        const y2 = (el.y2 ?? 0.5) * height;
        const marker = el.type === 'arrow' ? ' marker-end="url(#arrowhead)"' : '';
        return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${escapeXml(el.color)}" stroke-width="${el.strokeWidth}" stroke-linecap="round"${marker} />`;
      }
      if (el.type === 'text') {
        return `<text x="${((el.x ?? 0.5) * width).toFixed(1)}" y="${((el.y ?? 0.5) * height).toFixed(1)}" fill="${escapeXml(el.color)}" font-size="18" font-family="sans-serif" text-anchor="middle">${escapeXml(el.text ?? '')}</text>`;
      }
      return '';
    })
    .join('\n  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <marker id="arrowhead" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
      <polygon points="0 0, 10 3.5, 0 7" fill="#C4B5FD" />
    </marker>
  </defs>
  <rect width="100%" height="100%" fill="#08080B" />
  ${body}
</svg>`;
}

export function exportDiagramToJson(elements: DiagramElement[]): string {
  return JSON.stringify(
    { version: 1, exportedAt: new Date().toISOString(), elements },
    null,
    2,
  );
}
