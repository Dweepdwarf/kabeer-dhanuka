import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Camera,
  Calendar,
  Clock,
  Compass,
  Eye,
  EyeOff,
  FileBox,
  Layers,
  Move,
  Rotate3D,
  Sparkles,
  X,
} from 'lucide-react';
import { HOLOGRAM_PRESETS } from '../../services/spatial/hologramModels';
import {
  spatialStore,
  type HologramPanelState,
  type SpatialState,
} from '../../services/spatial/spatialStore';
import type { VisionFrameSnapshot } from '../../types/vision';

interface HologramPanelCardProps {
  panel: HologramPanelState;
  spatial: SpatialState;
  viewportSize: { width: number; height: number };
  visionSnapshot: VisionFrameSnapshot | null;
  cameraActive: boolean;
  onToggleCamera?: () => void;
  fpsHistory: number[];
  gltfPartLabels: Array<{ id: string; label: string; description: string }>;
  animationNames: string[];
  activeAnimation: string | null;
  onSelectAnimation?: (name: string | null) => void;
}

interface SystemMetricsData {
  cpuPercent?: number;
  memoryPercent?: number;
  memoryUsedGb?: number;
  memoryTotalGb?: number;
  gpuName?: string;
  gpuUtil?: number;
  gpuTemp?: number;
  source: 'daemon' | 'browser';
}

interface LocalScheduleItem {
  id: string;
  time: string;
  text: string;
  done: boolean;
}

const SCHEDULE_KEY = 'vision.spatial.schedule.v1';

function loadSchedule(): LocalScheduleItem[] {
  try {
    const raw = window.localStorage.getItem(SCHEDULE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 20) : [];
  } catch {
    return [];
  }
}

export const HologramPanelCard: React.FC<HologramPanelCardProps> = ({
  panel,
  spatial,
  viewportSize,
  visionSnapshot,
  cameraActive,
  onToggleCamera,
  fpsHistory,
  gltfPartLabels,
  animationNames,
  activeAnimation,
  onSelectAnimation,
}) => {
  const [showTilt, setShowTilt] = useState(false);
  const [metrics, setMetrics] = useState<SystemMetricsData>({ source: 'browser' });
  const [clock, setClock] = useState(() => new Date());
  const [weatherText, setWeatherText] = useState<string | null>(null);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [schedule, setSchedule] = useState<LocalScheduleItem[]>(() =>
    typeof window !== 'undefined' ? loadSchedule() : [],
  );
  const [newItemText, setNewItemText] = useState('');

  const dragRef = useRef<{
    kind: 'move' | 'resize';
    startX: number;
    startY: number;
    origLeft: number;
    origTop: number;
    origW: number;
    origH: number;
  } | null>(null);

  // Convert negative x offset (anchored right) to concrete left px inside viewport
  const computedLeft =
    panel.x < 0
      ? Math.max(12, viewportSize.width - panel.width + panel.x)
      : Math.max(12, Math.min(viewportSize.width - panel.width - 12, panel.x));
  const computedTop = Math.max(52, Math.min(viewportSize.height - panel.height - 64, panel.y));

  useEffect(() => {
    if (panel.kind !== 'weather_time') return;
    const id = window.setInterval(() => setClock(new Date()), 1000);
    return () => window.clearInterval(id);
  }, [panel.kind]);

  useEffect(() => {
    if (panel.kind !== 'system_metrics') return;
    let alive = true;
    const poll = async () => {
      try {
        const res = await fetch('/api/v2/pc/system/metrics', { signal: AbortSignal.timeout(2500) });
        if (res.ok) {
          const data = await res.json();
          if (!alive) return;
          if (data && (typeof data.cpuPercent === 'number' || typeof data.memoryPercent === 'number')) {
            setMetrics({
              cpuPercent: data.cpuPercent,
              memoryPercent: data.memoryPercent,
              memoryUsedGb: data.memoryUsedGb,
              memoryTotalGb: data.memoryTotalGb,
              gpuName: data.gpuName,
              gpuUtil: data.gpuUtil,
              gpuTemp: data.gpuTemp,
              source: 'daemon',
            });
            return;
          }
        }
      } catch {
        // Fallback to browser hardware info
      }
      if (!alive) return;
      const nav = navigator as Navigator & { deviceMemory?: number };
      setMetrics({
        memoryTotalGb: nav.deviceMemory,
        gpuName: spatial.perf.rendererLabel !== 'Idle' ? spatial.perf.rendererLabel : undefined,
        source: 'browser',
      });
    };
    void poll();
    const timer = window.setInterval(poll, 4500);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [panel.kind, spatial.perf.rendererLabel]);

  const fetchLocalWeather = () => {
    if (!navigator.geolocation) {
      setWeatherText('Geolocation unavailable in this browser.');
      return;
    }
    setWeatherLoading(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;
          const res = await fetch(
            `https://api.open-meteo.com/v1/forecast?latitude=${latitude.toFixed(3)}&longitude=${longitude.toFixed(3)}&current=temperature_2m,relative_humidity_2m,wind_speed_10m`,
            { signal: AbortSignal.timeout(5000) },
          );
          if (!res.ok) throw new Error('Weather service unreachable');
          const json = await res.json();
          const cur = json?.current;
          if (cur && typeof cur.temperature_2m === 'number') {
            setWeatherText(
              `${cur.temperature_2m.toFixed(1)}°C · ${cur.relative_humidity_2m ?? '--'}% RH · ${cur.wind_speed_10m ?? '--'} km/h`,
            );
          } else {
            setWeatherText('No current weather readings returned.');
          }
        } catch {
          setWeatherText('Unable to reach weather feed (offline).');
        } finally {
          setWeatherLoading(false);
        }
      },
      () => {
        setWeatherText('Location permission denied.');
        setWeatherLoading(false);
      },
      { timeout: 6000 },
    );
  };

  const saveSchedule = (next: LocalScheduleItem[]) => {
    setSchedule(next);
    try {
      window.localStorage.setItem(SCHEDULE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const onPointerDownMove = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      kind: 'move',
      startX: e.clientX,
      startY: e.clientY,
      origLeft: computedLeft,
      origTop: computedTop,
      origW: panel.width,
      origH: panel.height,
    };
    spatialStore.updatePanel(panel.id, {});
  };

  const onPointerDownResize = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      kind: 'resize',
      startX: e.clientX,
      startY: e.clientY,
      origLeft: computedLeft,
      origTop: computedTop,
      origW: panel.width,
      origH: panel.height,
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    e.stopPropagation();
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (drag.kind === 'move') {
      spatialStore.updatePanel(panel.id, {
        x: Math.max(8, Math.min(viewportSize.width - panel.width - 8, drag.origLeft + dx)),
        y: Math.max(48, Math.min(viewportSize.height - 60, drag.origTop + dy)),
      });
    } else {
      spatialStore.updatePanel(panel.id, {
        width: drag.origW + dx,
        height: drag.origH + dy,
      });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (!dragRef.current) return;
    e.stopPropagation();
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    dragRef.current = null;
  };

  const renderIcon = () => {
    switch (panel.kind) {
      case 'system_metrics':
        return <Activity className="h-3.5 w-3.5 text-red-400" />;
      case 'weather_time':
        return <Clock className="h-3.5 w-3.5 text-red-400" />;
      case 'calendar_schedule':
        return <Calendar className="h-3.5 w-3.5 text-red-400" />;
      case 'chart_3d':
        return <BarChart3 className="h-3.5 w-3.5 text-red-400" />;
      case 'spatial_map':
        return <Compass className="h-3.5 w-3.5 text-red-400" />;
      case 'camera_analysis':
        return <Camera className="h-3.5 w-3.5 text-red-400" />;
      case 'ai_concept':
        return <Sparkles className="h-3.5 w-3.5 text-red-400" />;
      case 'model_inspector':
        return <FileBox className="h-3.5 w-3.5 text-red-400" />;
      default:
        return <Layers className="h-3.5 w-3.5 text-red-400" />;
    }
  };

  const presetMeta = HOLOGRAM_PRESETS.find((p) => p.id === spatial.object.preset);
  const partsList = spatial.object.customModelUrl
    ? gltfPartLabels
    : presetMeta?.parts ?? [];
  const activePartMeta = partsList.find((p) => p.id === spatial.object.selectedPart);
  const isFocused = spatial.activePanelId === panel.id;

  const renderBody = () => {
    if (panel.kind === 'system_metrics') {
      return (
        <div className="space-y-2 text-[11px] text-zinc-300">
          <div className="flex items-center justify-between">
            <span className="text-zinc-500">Frame Rate</span>
            <span className="font-mono text-zinc-100">{spatial.perf.fps || 0} FPS ({spatial.perf.frameMs.toFixed(1)} ms)</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-zinc-500">Draw Calls / Tris</span>
            <span className="font-mono text-zinc-100">{spatial.perf.drawCalls} / {spatial.perf.triangles.toLocaleString()}</span>
          </div>
          {metrics.source === 'daemon' && typeof metrics.cpuPercent === 'number' && (
            <div className="space-y-1">
              <div className="flex justify-between">
                <span className="text-zinc-500">Host CPU</span>
                <span className="font-mono text-red-300">{Math.round(metrics.cpuPercent)}%</span>
              </div>
              <div className="h-1 w-full bg-zinc-800">
                <div className="h-full bg-red-500" style={{ width: `${Math.min(100, Math.max(0, metrics.cpuPercent))}%` }} />
              </div>
            </div>
          )}
          {metrics.source === 'daemon' && typeof metrics.memoryPercent === 'number' && (
            <div className="space-y-1">
              <div className="flex justify-between">
                <span className="text-zinc-500">Host RAM</span>
                <span className="font-mono text-zinc-100">{Math.round(metrics.memoryPercent)}%</span>
              </div>
              <div className="h-1 w-full bg-zinc-800">
                <div className="h-full bg-zinc-300" style={{ width: `${Math.min(100, Math.max(0, metrics.memoryPercent))}%` }} />
              </div>
            </div>
          )}
          {metrics.source === 'browser' && (
            <div className="flex items-center justify-between">
              <span className="text-zinc-500">CPU Threads / Mem</span>
              <span className="font-mono text-zinc-200">
                {navigator.hardwareConcurrency || '?'}T{metrics.memoryTotalGb ? ` · ${metrics.memoryTotalGb}GB` : ''}
              </span>
            </div>
          )}
          <div className="truncate border-t border-red-500/15 pt-1.5 text-[10px] text-zinc-500">
            {spatial.perf.isSoftwareGl ? 'Software WebGL · ' : 'GPU · '}
            {spatial.perf.rendererLabel}
          </div>
        </div>
      );
    }

    if (panel.kind === 'weather_time') {
      return (
        <div className="space-y-2">
          <div className="font-mono text-2xl font-light tracking-tight text-white">
            {clock.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </div>
          <div className="text-[11px] text-zinc-400">
            {clock.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
          </div>
          <div className="border-t border-red-500/15 pt-2">
            {weatherText ? (
              <div className="text-[11px] text-zinc-200">{weatherText}</div>
            ) : (
              <button
                type="button"
                onClick={fetchLocalWeather}
                disabled={weatherLoading}
                className="rounded border border-red-500/30 bg-red-950/30 px-2.5 py-1 text-[10px] text-red-200 transition-colors hover:bg-red-900/40 disabled:opacity-50"
              >
                {weatherLoading ? 'Fetching weather…' : 'Load Local Weather'}
              </button>
            )}
          </div>
        </div>
      );
    }

    if (panel.kind === 'calendar_schedule') {
      return (
        <div className="flex h-full flex-col gap-2 text-[11px]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = newItemText.trim();
              if (!trimmed) return;
              saveSchedule([
                ...schedule,
                {
                  id: `s-${Date.now()}`,
                  time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                  text: trimmed,
                  done: false,
                },
              ]);
              setNewItemText('');
            }}
            className="flex gap-1"
          >
            <input
              value={newItemText}
              onChange={(e) => setNewItemText(e.target.value)}
              placeholder="Add focus item…"
              className="min-w-0 flex-1 rounded border border-zinc-800 bg-black/60 px-2 py-1 text-[11px] text-zinc-100 placeholder-zinc-600 focus:border-red-500/50 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded border border-red-500/35 bg-red-950/40 px-2 py-1 text-[10px] text-red-200 hover:bg-red-900/50"
            >
              Add
            </button>
          </form>
          <div className="flex-1 space-y-1 overflow-y-auto pr-1">
            {schedule.length === 0 ? (
              <div className="text-[10px] text-zinc-500">No items scheduled yet.</div>
            ) : (
              schedule.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 rounded bg-white/[0.03] px-2 py-1">
                  <button
                    type="button"
                    onClick={() =>
                      saveSchedule(
                        schedule.map((s) => (s.id === item.id ? { ...s, done: !s.done } : s)),
                      )
                    }
                    className={`truncate text-left ${item.done ? 'text-zinc-500 line-through' : 'text-zinc-200'}`}
                  >
                    <span className="mr-1.5 font-mono text-[9px] text-red-400">{item.time}</span>
                    {item.text}
                  </button>
                  <button
                    type="button"
                    onClick={() => saveSchedule(schedule.filter((s) => s.id !== item.id))}
                    className="text-zinc-600 hover:text-red-400"
                    aria-label="Remove item"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      );
    }

    if (panel.kind === 'chart_3d') {
      const series = fpsHistory.length > 1 ? fpsHistory.slice(-24) : [0, 0];
      const maxVal = Math.max(60, ...series);
      const pts = series
        .map((v, i) => {
          const px = (i / Math.max(1, series.length - 1)) * 220;
          const py = 72 - (v / maxVal) * 62;
          return `${px.toFixed(1)},${py.toFixed(1)}`;
        })
        .join(' ');
      return (
        <div className="space-y-1.5">
          <svg viewBox="0 0 220 76" className="h-[78px] w-full overflow-visible">
            <line x1="0" y1="72" x2="220" y2="72" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
            <line x1="0" y1="36" x2="220" y2="36" stroke="rgba(220,38,38,0.18)" strokeDasharray="3 3" strokeWidth="1" />
            <polyline fill="none" stroke="#ef4444" strokeWidth="2" points={pts} />
          </svg>
          <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
            <span>Live Render FPS</span>
            <span className="text-zinc-100">{spatial.perf.fps} / {maxVal} max</span>
          </div>
        </div>
      );
    }

    if (panel.kind === 'spatial_map') {
      const ox = 70 + (spatial.object.posX / 3.5) * 48;
      const oy = 52 - (spatial.object.posZ / 3.0) * 34;
      return (
        <div className="flex flex-col items-center gap-1.5">
          <svg viewBox="0 0 140 104" className="h-[92px] w-full rounded border border-red-500/15 bg-black/50">
            <circle cx="70" cy="52" r="42" fill="none" stroke="rgba(220,38,38,0.22)" strokeWidth="1" />
            <circle cx="70" cy="52" r="24" fill="none" stroke="rgba(220,38,38,0.22)" strokeWidth="1" />
            <line x1="20" y1="52" x2="120" y2="52" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
            <line x1="70" y1="6" x2="70" y2="98" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
            <circle cx={ox} cy={oy} r="4.5" fill="#ef4444" />
            <circle cx={ox} cy={oy} r="9" fill="none" stroke="#f8fafc" strokeOpacity="0.6" strokeWidth="1" />
          </svg>
          <div className="flex w-full justify-between font-mono text-[10px] text-zinc-400">
            <span>
              X:{spatial.object.posX.toFixed(1)} Y:{spatial.object.posY.toFixed(1)} Z:{spatial.object.posZ.toFixed(1)}
            </span>
            <span className="text-red-300">AR: {spatial.arObjects.length}</span>
          </div>
        </div>
      );
    }

    if (panel.kind === 'camera_analysis') {
      const hands = visionSnapshot?.hands.length ?? 0;
      const objects = visionSnapshot?.objects ?? [];
      return (
        <div className="space-y-2 text-[11px] text-zinc-300">
          <div className="flex items-center justify-between">
            <span className="text-zinc-500">Camera Stream</span>
            {onToggleCamera ? (
              <button
                type="button"
                onClick={onToggleCamera}
                className={`rounded border px-2 py-0.5 text-[10px] transition-colors ${
                  cameraActive
                    ? 'border-red-500/45 bg-red-950/50 text-red-200'
                    : 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:border-red-500/40'
                }`}
              >
                {cameraActive ? 'Stop Camera' : 'Enable Camera'}
              </button>
            ) : (
              <span className="font-mono text-zinc-400">{cameraActive ? 'Active' : 'Off'}</span>
            )}
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-500">Tracked Hands</span>
            <span className="font-mono text-zinc-100">{hands}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-zinc-500">Detected Objects</span>
            <span className="font-mono text-zinc-100">{objects.length}</span>
          </div>
          {objects.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {objects.slice(0, 5).map((o) => (
                <span key={o.id} className="rounded border border-red-500/20 bg-red-950/25 px-1.5 py-0.5 text-[10px] text-zinc-200">
                  {o.label} {Math.round(o.confidence * 100)}%
                </span>
              ))}
            </div>
          )}
          {visionSnapshot?.scene?.environmentHint && (
            <div className="truncate border-t border-red-500/15 pt-1 text-[10px] text-zinc-400">
              Scene: {visionSnapshot.scene.environmentHint}
            </div>
          )}
        </div>
      );
    }

    if (panel.kind === 'ai_concept') {
      const c = spatial.activeConceptSummary;
      return (
        <div className="space-y-1.5 text-[11px] leading-relaxed text-zinc-300">
          {c ? (
            <>
              <div className="font-medium text-white">{c.title}</div>
              <p className="text-zinc-300/90">{c.explanation}</p>
              <div className="pt-1 font-mono text-[10px] text-red-400">Model: {c.preset.replace(/_/g, ' ')}</div>
            </>
          ) : (
            <p className="text-zinc-500">
              Ask VISION to explain a brain, economic trend, solar system, or cognitive model to project it here.
            </p>
          )}
        </div>
      );
    }

    if (panel.kind === 'model_inspector') {
      return (
        <div className="flex h-full flex-col gap-1.5 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium text-zinc-100">
              {spatial.object.customModelName || presetMeta?.label || spatial.object.preset}
            </span>
            <button
              type="button"
              onClick={() => spatialStore.updateObject({ exploded: !spatial.object.exploded })}
              className={`rounded border px-1.5 py-0.5 text-[9px] uppercase tracking-wider ${
                spatial.object.exploded
                  ? 'border-red-500 bg-red-600/25 text-red-200'
                  : 'border-zinc-700 text-zinc-400 hover:border-red-500/40'
              }`}
            >
              {spatial.object.exploded ? 'Reassemble' : 'Explode'}
            </button>
          </div>
          {activePartMeta ? (
            <div className="rounded border border-red-500/25 bg-red-950/20 px-2 py-1 text-[10px] text-zinc-200">
              <div className="font-medium text-red-300">{activePartMeta.label}</div>
              <div className="text-zinc-400">{activePartMeta.description}</div>
            </div>
          ) : null}
          <div className="flex-1 space-y-0.5 overflow-y-auto pr-1">
            {partsList.map((part) => {
              const hidden = spatial.object.hiddenParts.includes(part.id);
              const selected = spatial.object.selectedPart === part.id;
              return (
                <div
                  key={part.id}
                  className={`flex items-center justify-between rounded px-1.5 py-0.5 ${
                    selected ? 'bg-red-600/25 text-white' : 'text-zinc-300 hover:bg-white/[0.04]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      spatialStore.updateObject({
                        selectedPart: selected ? null : part.id,
                      })
                    }
                    className="min-w-0 flex-1 truncate text-left text-[10px]"
                  >
                    {part.label}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = hidden
                        ? spatial.object.hiddenParts.filter((id) => id !== part.id)
                        : [...spatial.object.hiddenParts, part.id];
                      spatialStore.updateObject({ hiddenParts: next });
                    }}
                    className="ml-1.5 text-zinc-500 hover:text-zinc-200"
                    title={hidden ? 'Show part' : 'Hide part'}
                  >
                    {hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  </button>
                </div>
              );
            })}
          </div>
          {animationNames.length > 0 && onSelectAnimation && (
            <div className="border-t border-red-500/15 pt-1">
              <div className="flex items-center justify-between gap-1">
                <select
                  value={activeAnimation ?? ''}
                  onChange={(e) => onSelectAnimation(e.target.value || null)}
                  className="min-w-0 flex-1 rounded border border-zinc-800 bg-black px-1.5 py-0.5 text-[10px] text-zinc-200"
                >
                  {animationNames.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() =>
                    spatialStore.updateObject({ playAnimations: !spatial.object.playAnimations })
                  }
                  className="rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:border-red-500/40"
                >
                  {spatial.object.playAnimations ? 'Pause' : 'Play'}
                </button>
              </div>
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="text-[11px] leading-relaxed text-zinc-300">
        {panel.body || 'Holographic information panel.'}
      </div>
    );
  };

  return (
    <div
      style={{
        left: `${computedLeft}px`,
        top: `${computedTop}px`,
        width: `${panel.width}px`,
        height: `${panel.height}px`,
        zIndex: panel.zIndex,
        transform: `perspective(1100px) rotateY(${panel.rotateYDeg}deg) rotateX(${panel.rotateXDeg}deg)`,
        transformOrigin: 'center center',
      }}
      onPointerDown={() => spatialStore.updatePanel(panel.id, {})}
      className={`pointer-events-auto absolute flex flex-col overflow-hidden rounded-lg border bg-[#08080c]/92 text-zinc-100 shadow-[0_14px_38px_rgba(0,0,0,0.72)] transition-colors ${
        isFocused ? 'border-red-500/50' : 'border-red-500/22 hover:border-red-500/38'
      }`}
    >
      {/* Drag Handle Header */}
      <div
        onPointerDown={onPointerDownMove}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        className="flex cursor-grab items-center justify-between gap-2 border-b border-red-500/18 bg-[#0f0a0c]/95 px-2.5 py-1.5 active:cursor-grabbing"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {renderIcon()}
          <span className="truncate text-[11px] font-medium tracking-wide text-zinc-100">
            {panel.title}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setShowTilt((v) => !v)}
            className="rounded p-0.5 text-zinc-500 hover:bg-white/5 hover:text-zinc-200"
            title="Rotate panel tilt"
          >
            <Rotate3D className="h-3 w-3" />
          </button>
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => spatialStore.dismissPanel(panel.id)}
            className="rounded p-0.5 text-zinc-500 hover:bg-red-950/60 hover:text-red-300"
            title="Dismiss panel"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      </div>

      {showTilt && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="flex items-center gap-2 border-b border-red-500/15 bg-black/80 px-2.5 py-1 text-[10px] text-zinc-400"
        >
          <span>Y</span>
          <input
            type="range"
            min={-28}
            max={28}
            value={panel.rotateYDeg}
            onChange={(e) =>
              spatialStore.updatePanel(panel.id, { rotateYDeg: Number(e.target.value) })
            }
            className="h-1 flex-1 accent-red-500"
          />
          <span>X</span>
          <input
            type="range"
            min={-18}
            max={18}
            value={panel.rotateXDeg}
            onChange={(e) =>
              spatialStore.updatePanel(panel.id, { rotateXDeg: Number(e.target.value) })
            }
            className="h-1 flex-1 accent-red-500"
          />
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2">{renderBody()}</div>

      {/* Resize corner */}
      <div
        onPointerDown={onPointerDownResize}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        className="absolute bottom-0 right-0 flex h-4 w-4 cursor-nwse-resize items-end justify-end p-0.5 text-red-500/55 hover:text-red-300"
        title="Resize panel"
      >
        <Move className="h-2.5 w-2.5 rotate-45" />
      </div>
    </div>
  );
};
