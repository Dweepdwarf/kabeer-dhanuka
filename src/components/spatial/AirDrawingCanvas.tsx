import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Circle,
  Download,
  GitBranch,
  Link2,
  MousePointer2,
  Pencil,
  Sparkles,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import type { SpatialManipulationState } from '../../types/vision';
import {
  connectLastTwoShapes,
  convertAllFreehandToDigital,
  createGraphTemplate,
  createScientificDiagramTemplate,
  createShapeElement,
  exportDiagramToJson,
  exportDiagramToSvg,
  nextDiagramId,
  type DiagramElement,
  type DiagramElementType,
} from '../../services/spatial/diagramEngine';

interface AirDrawingCanvasProps {
  elements: DiagramElement[];
  spatialManipulation: SpatialManipulationState | null;
  handDrawingEnabled: boolean;
  onChangeElements: (next: DiagramElement[]) => void;
  onCreateFlowchart: () => void;
  onClose: () => void;
}

const COLORS = ['#22D3EE', '#8B5CF6', '#3B82F6', '#EF4444', '#F2F2F5'];

export const AirDrawingCanvas: React.FC<AirDrawingCanvasProps> = ({
  elements,
  spatialManipulation,
  handDrawingEnabled,
  onChangeElements,
  onCreateFlowchart,
  onClose,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [tool, setTool] = useState<'draw' | 'select' | 'circle' | 'rectangle' | 'arrow' | 'text'>('draw');
  const [color, setColor] = useState('#22D3EE');
  const [labelText, setLabelText] = useState('Label');
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [activeStroke, setActiveStroke] = useState<DiagramElement | null>(null);
  const draggingIdRef = useRef<string | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
  const airStrokeRef = useRef<DiagramElement | null>(null);

  const elementsRef = useRef(elements);
  elementsRef.current = elements;

  const getNormPos = (clientX: number, clientY: number): { x: number; y: number } => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0.5, y: 0.5 };
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  // Track hand-selected element and resize state for pinch-drag & two-finger resize
  const handSelectedIdRef = useRef<string | null>(null);
  const fistHoldStartRef = useRef<number | null>(null);

  // Live hand controls: index draws, pinch selects/drags, two fingers resize, open palm pauses, fist exits
  useEffect(() => {
    if (!handDrawingEnabled || !spatialManipulation) {
      fistHoldStartRef.current = null;
      handSelectedIdRef.current = null;
      if (airStrokeRef.current) {
        onChangeElements([...elementsRef.current, airStrokeRef.current]);
        airStrokeRef.current = null;
        setActiveStroke(null);
      }
      return;
    }

    const sm = spatialManipulation;

    // Closed fist held briefly exits drawing mode cleanly
    if (sm.isClosedFist) {
      if (airStrokeRef.current) {
        airStrokeRef.current = null;
        setActiveStroke(null);
      }
      if (fistHoldStartRef.current === null) {
        fistHoldStartRef.current = Date.now();
      } else if (Date.now() - fistHoldStartRef.current > 650) {
        fistHoldStartRef.current = null;
        onClose();
      }
      return;
    } else {
      fistHoldStartRef.current = null;
    }

    // Two-finger gesture resizes the most recent shape smoothly
    if (sm.isTwoFingerScroll && elementsRef.current.length > 0 && Math.abs(sm.dragDeltaX) + Math.abs(sm.dragDeltaY) > 0.002) {
      const scaleFactor = Math.max(0.9, Math.min(1.1, 1 + (sm.dragDeltaX - sm.dragDeltaY) * 2.2));
      const lastIdx = elementsRef.current.length - 1;
      const next = elementsRef.current.map((el, i) => {
        if (i !== lastIdx) return el;
        if (el.type === 'circle') {
          return { ...el, radius: Math.max(0.03, Math.min(0.35, (el.radius ?? 0.08) * scaleFactor)) };
        }
        if (el.type === 'rectangle') {
          return {
            ...el,
            width: Math.max(0.06, Math.min(0.7, (el.width ?? 0.2) * scaleFactor)),
            height: Math.max(0.05, Math.min(0.5, (el.height ?? 0.12) * scaleFactor)),
          };
        }
        return el;
      });
      onChangeElements(next);
      return;
    }

    // Pinch selects and drags the nearest element (or last element)
    if (sm.isPinching) {
      if (!handSelectedIdRef.current && elementsRef.current.length > 0 && sm.pointer) {
        let bestId = elementsRef.current[elementsRef.current.length - 1].id;
        let bestDist = Infinity;
        for (const el of elementsRef.current) {
          const ex = el.type === 'rectangle' ? (el.x ?? 0) + (el.width ?? 0) / 2 : el.x ?? 0.5;
          const ey = el.type === 'rectangle' ? (el.y ?? 0) + (el.height ?? 0) / 2 : el.y ?? 0.5;
          const d = Math.hypot(ex - sm.pointer.x, ey - sm.pointer.y);
          if (d < bestDist) {
            bestDist = d;
            bestId = el.id;
          }
        }
        handSelectedIdRef.current = bestId;
      }
      if (handSelectedIdRef.current && (Math.abs(sm.dragDeltaX) > 0.001 || Math.abs(sm.dragDeltaY) > 0.001)) {
        const targetId = handSelectedIdRef.current;
        onChangeElements(
          elementsRef.current.map((el) => {
            if (el.id !== targetId) return el;
            if (el.type === 'freehand' && el.points) {
              return { ...el, points: el.points.map((p) => ({ x: p.x + sm.dragDeltaX, y: p.y + sm.dragDeltaY })) };
            }
            if (el.type === 'line' || el.type === 'arrow') {
              return {
                ...el,
                x: (el.x ?? 0) + sm.dragDeltaX,
                y: (el.y ?? 0) + sm.dragDeltaY,
                x2: (el.x2 ?? 0) + sm.dragDeltaX,
                y2: (el.y2 ?? 0) + sm.dragDeltaY,
              };
            }
            return { ...el, x: (el.x ?? 0.5) + sm.dragDeltaX, y: (el.y ?? 0.5) + sm.dragDeltaY };
          }),
        );
      }
      return;
    } else {
      handSelectedIdRef.current = null;
    }

    if (sm.isPointing && sm.pointer && !sm.isOpenPalm) {
      const pt = { x: sm.pointer.x, y: sm.pointer.y };
      if (!airStrokeRef.current) {
        const stroke: DiagramElement = {
          id: nextDiagramId('air'),
          type: 'freehand',
          color,
          strokeWidth: 3,
          points: [pt],
        };
        airStrokeRef.current = stroke;
        setActiveStroke(stroke);
      } else {
        const prevPts = airStrokeRef.current.points ?? [];
        const last = prevPts[prevPts.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.008) {
          const updated: DiagramElement = {
            ...airStrokeRef.current,
            points: [...prevPts, pt],
          };
          airStrokeRef.current = updated;
          setActiveStroke(updated);
        }
      }
    } else if (airStrokeRef.current && (sm.isOpenPalm || !sm.isPointing)) {
      const finished = airStrokeRef.current;
      airStrokeRef.current = null;
      setActiveStroke(null);
      if ((finished.points?.length ?? 0) >= 2) {
        onChangeElements([...elementsRef.current, finished]);
      }
    }
  }, [spatialManipulation, handDrawingEnabled, color, onChangeElements, onClose]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = getNormPos(e.clientX, e.clientY);
    if (tool === 'draw') {
      const stroke: DiagramElement = {
        id: nextDiagramId('free'),
        type: 'freehand',
        color,
        strokeWidth: 2.5,
        points: [pt],
      };
      setActiveStroke(stroke);
      return;
    }
    if (tool === 'circle' || tool === 'rectangle' || tool === 'arrow' || tool === 'text') {
      const shape = createShapeElement(tool as Exclude<DiagramElementType, 'freehand'>, {
        x: pt.x,
        y: pt.y,
        x2: Math.min(0.95, pt.x + 0.18),
        y2: pt.y,
        color,
        text: tool === 'text' ? labelText.trim() || 'Label' : undefined,
      });
      onChangeElements([...elements, shape]);
      return;
    }
    // Select / drag nearest element
    if (tool === 'select') {
      const target = (e.target as Element).getAttribute('data-el-id');
      if (target) {
        draggingIdRef.current = target;
        dragOriginRef.current = pt;
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const pt = getNormPos(e.clientX, e.clientY);
    if (activeStroke && tool === 'draw') {
      const prev = activeStroke.points ?? [];
      setActiveStroke({ ...activeStroke, points: [...prev, pt] });
      return;
    }
    if (draggingIdRef.current && dragOriginRef.current) {
      const dx = pt.x - dragOriginRef.current.x;
      const dy = pt.y - dragOriginRef.current.y;
      dragOriginRef.current = pt;
      onChangeElements(
        elements.map((el) => {
          if (el.id !== draggingIdRef.current) return el;
          if (el.type === 'freehand' && el.points) {
            return { ...el, points: el.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
          }
          if (el.type === 'line' || el.type === 'arrow') {
            return {
              ...el,
              x: (el.x ?? 0) + dx,
              y: (el.y ?? 0) + dy,
              x2: (el.x2 ?? 0) + dx,
              y2: (el.y2 ?? 0) + dy,
            };
          }
          return { ...el, x: (el.x ?? 0.5) + dx, y: (el.y ?? 0.5) + dy };
        }),
      );
    }
  };

  const handlePointerUp = () => {
    if (activeStroke) {
      if ((activeStroke.points?.length ?? 0) >= 2) {
        onChangeElements([...elements, activeStroke]);
      }
      setActiveStroke(null);
    }
    draggingIdRef.current = null;
    dragOriginRef.current = null;
  };

  const handleConvert = () => {
    const { elements: next, convertedCount } = convertAllFreehandToDigital(elements);
    onChangeElements(next);
    setStatusNote(
      convertedCount > 0
        ? `Converted ${convertedCount} freehand stroke${convertedCount === 1 ? '' : 's'} into clean shapes.`
        : 'No freehand strokes matched a clean line, circle, or rectangle yet.',
    );
    window.setTimeout(() => setStatusNote(null), 3200);
  };

  const downloadFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderedElements = activeStroke ? [...elements, activeStroke] : elements;

  return (
    <div className="fixed inset-4 z-40 flex flex-col rounded-2xl border border-white/[0.12] bg-[#08080B]/95 overflow-hidden shadow-2xl">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#0C0C12] px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[12px] font-medium text-[#F2F2F5] mr-2">Air Diagram Board</span>
          {[
            { id: 'draw' as const, icon: Pencil, label: 'Draw' },
            { id: 'select' as const, icon: MousePointer2, label: 'Move' },
            { id: 'circle' as const, icon: Circle, label: 'Circle' },
            { id: 'rectangle' as const, icon: Square, label: 'Box' },
            { id: 'arrow' as const, icon: ArrowRight, label: 'Arrow' },
            { id: 'text' as const, icon: Type, label: 'Label' },
          ].map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTool(id)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] ${
                tool === id
                  ? 'border-[#7C3AED] bg-[#7C3AED]/20 text-[#F2F2F5]'
                  : 'border-white/[0.08] bg-[#14141B] text-[#A1A1AA] hover:text-[#F2F2F5]'
              }`}
            >
              <Icon className="h-3 w-3" />
              {label}
            </button>
          ))}
          {tool === 'text' && (
            <input
              type="text"
              value={labelText}
              onChange={(e) => setLabelText(e.target.value)}
              placeholder="Label text"
              className="w-24 rounded-md border border-white/[0.12] bg-[#14141B] px-2 py-0.5 text-[11px] text-[#F2F2F5] outline-none"
            />
          )}
          <div className="flex items-center gap-1 ml-1">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Color ${c}`}
                onClick={() => setColor(c)}
                className={`h-4 w-4 rounded-full border ${
                  color === c ? 'border-white scale-110' : 'border-white/20'
                }`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const res = connectLastTwoShapes(elements);
              if (res.connected) {
                onChangeElements(res.elements);
                setStatusNote('Connected last two shapes.');
              } else {
                setStatusNote('Add at least two shapes to connect.');
              }
              window.setTimeout(() => setStatusNote(null), 2600);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#14141B] px-2 py-1 text-[11px] text-[#E4E4EA]"
          >
            <Link2 className="h-3 w-3" />
            Connect
          </button>
          <button
            type="button"
            onClick={handleConvert}
            className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-[11px] text-cyan-200 hover:bg-cyan-500/20"
          >
            <Sparkles className="h-3 w-3" />
            Straighten
          </button>
          <button
            type="button"
            onClick={onCreateFlowchart}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#14141B] px-2 py-1 text-[11px] text-[#E4E4EA]"
          >
            <GitBranch className="h-3 w-3" />
            Flowchart
          </button>
          <button
            type="button"
            onClick={() => onChangeElements(createGraphTemplate())}
            className="rounded-lg border border-white/[0.08] bg-[#14141B] px-2 py-1 text-[11px] text-[#E4E4EA]"
          >
            Graph
          </button>
          <button
            type="button"
            onClick={() => onChangeElements(createScientificDiagramTemplate())}
            className="rounded-lg border border-white/[0.08] bg-[#14141B] px-2 py-1 text-[11px] text-[#E4E4EA]"
          >
            Science
          </button>
          <button
            type="button"
            onClick={() => onChangeElements(elements.slice(0, -1))}
            disabled={elements.length === 0}
            aria-label="Undo last element"
            className="rounded-lg border border-white/[0.08] bg-[#14141B] p-1 text-[#A1A1AA] disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onChangeElements([])}
            aria-label="Clear board"
            className="rounded-lg border border-white/[0.08] bg-[#14141B] p-1 text-[#A1A1AA] hover:text-red-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => downloadFile(exportDiagramToSvg(elements), 'jarvis-diagram.svg', 'image/svg+xml')}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#14141B] px-2 py-1 text-[11px] text-[#E4E4EA]"
          >
            <Download className="h-3 w-3" />
            SVG
          </button>
          <button
            type="button"
            onClick={() => downloadFile(exportDiagramToJson(elements), 'jarvis-diagram.json', 'application/json')}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#14141B] px-2 py-1 text-[11px] text-[#E4E4EA]"
          >
            <Download className="h-3 w-3" />
            JSON
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close air drawing board"
            className="rounded-lg p-1.5 text-[#A1A1AA] hover:bg-white/[0.06] hover:text-[#F2F2F5]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Interactive SVG Canvas */}
      <div className="relative flex-1 min-h-0">
        <svg
          ref={svgRef}
          viewBox="0 0 1000 600"
          preserveAspectRatio="none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className="h-full w-full touch-none cursor-crosshair"
        >
          <defs>
            <marker id="jarvis-arrow" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
              <polygon points="0 0, 10 3.5, 0 7" fill="#C4B5FD" />
            </marker>
          </defs>
          {renderedElements.map((el) => {
            if (el.type === 'freehand' && el.points && el.points.length > 1) {
              const d = el.points
                .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(p.x * 1000).toFixed(1)} ${(p.y * 600).toFixed(1)}`)
                .join(' ');
              return (
                <path
                  key={el.id}
                  data-el-id={el.id}
                  d={d}
                  fill="none"
                  stroke={el.color}
                  strokeWidth={el.strokeWidth}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              );
            }
            if (el.type === 'circle') {
              return (
                <circle
                  key={el.id}
                  data-el-id={el.id}
                  cx={(el.x ?? 0.5) * 1000}
                  cy={(el.y ?? 0.5) * 600}
                  r={(el.radius ?? 0.08) * 600}
                  fill="none"
                  stroke={el.color}
                  strokeWidth={el.strokeWidth}
                />
              );
            }
            if (el.type === 'rectangle') {
              const x = (el.x ?? 0.4) * 1000;
              const y = (el.y ?? 0.4) * 600;
              const w = (el.width ?? 0.2) * 1000;
              const h = (el.height ?? 0.12) * 600;
              return (
                <g key={el.id} data-el-id={el.id}>
                  <rect
                    data-el-id={el.id}
                    x={x}
                    y={y}
                    width={w}
                    height={h}
                    rx={8}
                    fill="#12121A"
                    fillOpacity={0.75}
                    stroke={el.color}
                    strokeWidth={el.strokeWidth}
                  />
                  {el.text && (
                    <text
                      data-el-id={el.id}
                      x={x + w / 2}
                      y={y + h / 2 + 5}
                      fill="#F2F2F5"
                      fontSize={16}
                      textAnchor="middle"
                    >
                      {el.text}
                    </text>
                  )}
                </g>
              );
            }
            if (el.type === 'line' || el.type === 'arrow') {
              return (
                <line
                  key={el.id}
                  data-el-id={el.id}
                  x1={(el.x ?? 0.3) * 1000}
                  y1={(el.y ?? 0.5) * 600}
                  x2={(el.x2 ?? 0.7) * 1000}
                  y2={(el.y2 ?? 0.5) * 600}
                  stroke={el.color}
                  strokeWidth={el.strokeWidth}
                  strokeLinecap="round"
                  markerEnd={el.type === 'arrow' ? 'url(#jarvis-arrow)' : undefined}
                />
              );
            }
            if (el.type === 'text') {
              return (
                <text
                  key={el.id}
                  data-el-id={el.id}
                  x={(el.x ?? 0.5) * 1000}
                  y={(el.y ?? 0.5) * 600}
                  fill={el.color}
                  fontSize={18}
                  textAnchor="middle"
                >
                  {el.text}
                </text>
              );
            }
            return null;
          })}

          {/* Live Index-Finger Air Cursor */}
          {handDrawingEnabled && spatialManipulation?.pointer && (
            <circle
              cx={spatialManipulation.pointer.x * 1000}
              cy={spatialManipulation.pointer.y * 600}
              r={spatialManipulation.isPointing ? 9 : 6}
              fill={spatialManipulation.isPointing ? color : 'none'}
              fillOpacity={0.35}
              stroke={spatialManipulation.isOpenPalm ? '#F59E0B' : color}
              strokeWidth={2}
            />
          )}
        </svg>

        {statusNote && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 rounded-lg border border-white/[0.12] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#E4E4EA]">
            {statusNote}
          </div>
        )}
      </div>
    </div>
  );
};
