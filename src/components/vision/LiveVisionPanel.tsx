import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Camera,
  CameraOff,
  Check,
  Copy,
  FileText,
  FlipHorizontal,
  Pause,
  Play,
  QrCode,
  Radio,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { HAND_CONNECTIONS } from '../../services/vision/HandGestureService';
import { POSE_CONNECTIONS } from '../../services/vision/FaceAndPoseService';
import { visionOrchestrator, type VisionState } from '../../services/vision/VisionOrchestrator';

interface LiveVisionPanelProps {
  onSaveSummaryToMemory?: (summary: string) => void;
  onOpenVisionSettings?: () => void;
}

export const LiveVisionPanel: React.FC<LiveVisionPanelProps> = ({
  onSaveSummaryToMemory,
  onOpenVisionSettings,
}) => {
  const [state, setState] = useState<VisionState>(() => visionOrchestrator.getState());
  const [question, setQuestion] = useState('');
  const [localAnswer, setLocalAnswer] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [activeInspectorTab, setActiveInspectorTab] = useState<
    'scene' | 'objects' | 'ocr' | 'codes' | 'memory'
  >('scene');
  const [savedToast, setSavedToast] = useState<string | null>(null);

  const primaryVideoRef = useRef<HTMLVideoElement | null>(null);
  const secondaryVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const unsub = visionOrchestrator.subscribe(setState);
    void visionOrchestrator.refreshDevices();
    return unsub;
  }, []);

  useEffect(() => {
    const el = primaryVideoRef.current;
    if (!el) return;
    if (state.primaryStream) {
      el.muted = true;
      el.playsInline = true;
      if (el.srcObject !== state.primaryStream) {
        el.srcObject = state.primaryStream;
      }
      visionOrchestrator.attachVideoElement(el);
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
      visionOrchestrator.detachVideoElement(el);
    }
    return () => {
      el.srcObject = null;
      visionOrchestrator.detachVideoElement(el);
    };
  }, [state.primaryStream]);

  useEffect(() => {
    const el = secondaryVideoRef.current;
    if (!el) return;
    if (state.secondaryStream) {
      if (el.srcObject !== state.secondaryStream) el.srcObject = state.secondaryStream;
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [state.secondaryStream]);

  const isActive = state.status === 'active';
  const isPaused = state.status === 'paused';
  const isRequesting = state.status === 'requesting';
  const { settings, snapshot } = state;
  const { camera } = settings;

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (!q) return;

    // Answer structured object questions locally first when possible
    const localHit = visionOrchestrator.answerLocalQuestion(q);
    if (localHit) {
      setLocalAnswer(localHit);
    } else {
      setLocalAnswer(null);
    }

    // If question looks open-ended or no local hit, query OpenRouter Vision with a single frame
    if (!localHit || /\b(read|explain|describe|brand|color|colour|text|document|detail|why|what is this)\b/i.test(q)) {
      await visionOrchestrator.analyzeCurrentFrameWithCloud(q);
    }
    setQuestion('');
  };

  const handleSaveToMemory = (text: string) => {
    if (!onSaveSummaryToMemory || !text.trim()) return;
    onSaveSummaryToMemory(text.trim());
    setSavedToast('Saved visual summary to JARVIS Memory.');
    window.setTimeout(() => setSavedToast(null), 2600);
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[#050507] px-5 py-6 md:px-8">
      <div className="mx-auto w-full max-w-[1320px] space-y-5">
        {/* Header */}
        <header className="flex flex-col gap-3 border-b border-white/[0.06] pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-[22px] font-medium tracking-[-0.02em] text-[#F2F2F5]">
                Live Vision Mode
              </h1>
              {isActive && (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300">
                  <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                  Camera active
                </span>
              )}
              {snapshot.telemetry.cloudAnalysisActive && (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-300">
                  <Radio className="h-3.5 w-3.5 animate-pulse" />
                  Transmitting snapshot to OpenRouter…
                </span>
              )}
            </div>
            <p className="mt-1 text-[13px] text-[#8B8B96]">
              On-device detection, tracking, gestures, OCR, and safe QR decoding — plus opt-in OpenRouter Vision snapshot analysis.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isActive && !isPaused ? (
              <button
                type="button"
                disabled={isRequesting}
                onClick={() => void visionOrchestrator.startCamera()}
                className="inline-flex items-center gap-2 rounded-lg bg-[#7C3AED] px-4 py-2 text-[12px] font-medium text-white hover:bg-[#6D28D9] disabled:opacity-60"
              >
                <Camera className="h-3.5 w-3.5" />
                {isRequesting ? 'Requesting access…' : 'Start camera'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() =>
                    isPaused ? visionOrchestrator.resumeCamera() : visionOrchestrator.pauseCamera()
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-2 text-[12px] font-medium text-[#F2F2F5] hover:border-white/[0.2]"
                >
                  {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                  {isPaused ? 'Resume' : 'Pause'}
                </button>
                <button
                  type="button"
                  onClick={() => visionOrchestrator.stopAll()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12px] font-medium text-red-200 hover:bg-red-500/20"
                >
                  <CameraOff className="h-3.5 w-3.5" />
                  Stop camera
                </button>
              </>
            )}

            {onOpenVisionSettings && (
              <button
                type="button"
                onClick={onOpenVisionSettings}
                className="rounded-lg border border-white/[0.1] bg-[#0B0B0F] px-3 py-2 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5]"
              >
                Vision settings
              </button>
            )}
          </div>
        </header>

        {savedToast && (
          <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2 text-[12px] text-emerald-200">
            {savedToast}
          </div>
        )}

        {/* Main 2-column workspace */}
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.55fr_1fr]">
          {/* Left: Video + Real SVG Overlays + Controls */}
          <div className="space-y-4">
            <div className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-[#09090D]">
              <video
                ref={primaryVideoRef}
                autoPlay
                playsInline
                muted
                className={`h-full w-full object-cover transition-opacity ${
                  (isActive || isPaused) && camera.previewVisible ? 'opacity-100' : 'opacity-0'
                } ${camera.mirror ? '-scale-x-100' : ''}`}
              />

              {/* Real Detection Overlay SVG (normalized 0..1000 space) */}
              {isActive && camera.previewVisible && (
                <svg
                  viewBox="0 0 1000 1000"
                  preserveAspectRatio="none"
                  className="pointer-events-none absolute inset-0 h-full w-full"
                >
                  {/* Object bounding boxes */}
                  {snapshot.objects.map((obj) => (
                    <g key={obj.trackId ?? obj.id}>
                      <rect
                        x={obj.bbox.x * 1000}
                        y={obj.bbox.y * 1000}
                        width={obj.bbox.width * 1000}
                        height={obj.bbox.height * 1000}
                        fill="rgba(124, 58, 237, 0.08)"
                        stroke="#A78BFA"
                        strokeWidth="2.5"
                        rx="6"
                      />
                      <text
                        x={obj.bbox.x * 1000 + 6}
                        y={Math.max(22, obj.bbox.y * 1000 - 8)}
                        fill="#EDE9FE"
                        fontSize="20"
                        fontFamily="ui-sans-serif, system-ui, sans-serif"
                        fontWeight="600"
                      >
                        {obj.label} {Math.round(obj.confidence * 100)}%
                        {obj.trackId ? ` · ${obj.trackId}` : ''}
                      </text>
                    </g>
                  ))}

                  {/* Face bounding boxes */}
                  {snapshot.faces.map((face) => (
                    <g key={face.id}>
                      <rect
                        x={face.bbox.x * 1000}
                        y={face.bbox.y * 1000}
                        width={face.bbox.width * 1000}
                        height={face.bbox.height * 1000}
                        fill="none"
                        stroke="#34D399"
                        strokeWidth="2"
                        strokeDasharray="8 4"
                        rx="6"
                      />
                      <text
                        x={face.bbox.x * 1000 + 6}
                        y={Math.max(22, face.bbox.y * 1000 - 8)}
                        fill="#A7F3D0"
                        fontSize="18"
                        fontFamily="ui-sans-serif, system-ui, sans-serif"
                      >
                        {face.headDirection}
                        {face.topExpression ? ` · ~${face.topExpression.label}` : ''}
                      </text>
                    </g>
                  ))}

                  {/* Pose 33-pt skeleton */}
                  {snapshot.poses.map((pose) => (
                    <g key={pose.id}>
                      {POSE_CONNECTIONS.map(([a, b]) => {
                        const p1 = pose.landmarks[a];
                        const p2 = pose.landmarks[b];
                        if (!p1 || !p2 || (p1.visibility ?? 1) < 0.35 || (p2.visibility ?? 1) < 0.35) {
                          return null;
                        }
                        return (
                          <line
                            key={`${a}-${b}`}
                            x1={p1.x * 1000}
                            y1={p1.y * 1000}
                            x2={p2.x * 1000}
                            y2={p2.y * 1000}
                            stroke="#38BDF8"
                            strokeWidth="2.5"
                            strokeOpacity="0.8"
                          />
                        );
                      })}
                    </g>
                  ))}

                  {/* Hand 21-pt skeletons */}
                  {snapshot.hands.map((hand) => (
                    <g key={`${hand.handedness}-${hand.index}`}>
                      {HAND_CONNECTIONS.map(([a, b]) => {
                        const p1 = hand.landmarks[a];
                        const p2 = hand.landmarks[b];
                        if (!p1 || !p2) return null;
                        return (
                          <line
                            key={`${a}-${b}`}
                            x1={p1.x * 1000}
                            y1={p1.y * 1000}
                            x2={p2.x * 1000}
                            y2={p2.y * 1000}
                            stroke="#C4B5FD"
                            strokeWidth="2.5"
                          />
                        );
                      })}
                      {hand.landmarks.map((pt, idx) => (
                        <circle
                          key={idx}
                          cx={pt.x * 1000}
                          cy={pt.y * 1000}
                          r={idx === 4 || idx === 8 ? 5.5 : 3.5}
                          fill={idx === 4 || idx === 8 ? '#FDE68A' : '#7C3AED'}
                        />
                      ))}
                    </g>
                  ))}

                  {/* QR / Barcode boxes */}
                  {snapshot.codes.map((code) =>
                    code.bbox ? (
                      <rect
                        key={code.id}
                        x={code.bbox.x * 1000}
                        y={code.bbox.y * 1000}
                        width={code.bbox.width * 1000}
                        height={code.bbox.height * 1000}
                        fill="rgba(251, 191, 36, 0.1)"
                        stroke="#FBBF24"
                        strokeWidth="3"
                        rx="4"
                      />
                    ) : null,
                  )}
                </svg>
              )}

              {/* Idle state */}
              {!isActive && !isPaused && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
                  <Camera className="h-9 w-9 text-[#5C5C66]" />
                  <div>
                    <div className="text-[14px] font-medium text-[#E4E4EA]">Camera is OFF</div>
                    <p className="mt-1 max-w-sm text-[12px] text-[#8B8B96]">
                      Click Start camera to grant permission for local vision. Nothing leaves your device unless you explicitly analyse a snapshot.
                    </p>
                  </div>
                </div>
              )}

              {/* Optional secondary camera PIP */}
              {state.secondaryStream && (
                <div className="absolute right-3 bottom-3 w-40 aspect-video overflow-hidden rounded-lg border border-white/[0.2] bg-black">
                  <video
                    ref={secondaryVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute bottom-1 left-1.5 text-[10px] text-white/80">
                    Secondary
                  </span>
                </div>
              )}

              {/* Subtle bottom telemetry bar */}
              {isActive && (
                <div className="absolute bottom-3 left-3 flex flex-wrap items-center gap-2 rounded-lg bg-black/70 px-3 py-1.5 text-[11px] text-[#E4E4EA] backdrop-blur-sm">
                  <span className="font-mono tabular-nums">{snapshot.telemetry.fps} FPS</span>
                  <span className="text-[#5C5C66]">·</span>
                  <span>{snapshot.telemetry.delegateUsed}</span>
                  <span className="text-[#5C5C66]">·</span>
                  <span>{snapshot.objects.length} obj</span>
                  <span className="text-[#5C5C66]">·</span>
                  <span>{snapshot.hands.length} hand</span>
                  {snapshot.hands[0]?.gesture && snapshot.hands[0].gesture !== 'None' && (
                    <>
                      <span className="text-[#5C5C66]">·</span>
                      <span className="text-[#C4B5FD] font-medium">
                        {snapshot.hands[0].gesture}
                      </span>
                    </>
                  )}
                </div>
              )}
            </div>

            {state.error && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-[12px] text-red-200">
                <span>{state.error}</span>
                <button
                  type="button"
                  onClick={() => {
                    visionOrchestrator.updateCameraSettings({
                      primaryDeviceId: '',
                      resolution: 'auto',
                    });
                    void visionOrchestrator.startCamera('');
                  }}
                  className="shrink-0 rounded-lg border border-red-400/40 bg-red-500/20 px-2.5 py-1 text-[11px] font-medium text-red-100 hover:bg-red-500/30"
                >
                  Reset &amp; try default camera
                </button>
              </div>
            )}

            {/* Quick Camera & Action Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Primary camera"
                  value={camera.primaryDeviceId}
                  onChange={(e) => {
                    const id = e.target.value;
                    visionOrchestrator.updateCameraSettings({ primaryDeviceId: id });
                    if (isActive) void visionOrchestrator.startCamera(id);
                  }}
                  className="max-w-[200px] rounded-lg border border-white/[0.1] bg-[#14141B] px-2.5 py-1.5 text-[12px] text-[#F2F2F5]"
                >
                  <option value="">Default camera</option>
                  {state.devices.map((d) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => void visionOrchestrator.refreshDevices()}
                  className="rounded-lg border border-white/[0.08] bg-[#14141B] p-1.5 text-[#A1A1AA] hover:text-[#F2F2F5]"
                  title="Refresh cameras"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => visionOrchestrator.updateCameraSettings({ mirror: !camera.mirror })}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[12px] ${
                    camera.mirror
                      ? 'border-[#7C3AED]/50 bg-[#7C3AED]/15 text-[#EDE9FE]'
                      : 'border-white/[0.08] bg-[#14141B] text-[#A1A1AA]'
                  }`}
                >
                  <FlipHorizontal className="h-3.5 w-3.5" />
                  Mirror
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!isActive || state.ocrRunning}
                  onClick={() => {
                    setActiveInspectorTab('ocr');
                    void visionOrchestrator.runOcrSnapshot();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:border-white/[0.2] disabled:opacity-50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {state.ocrRunning ? 'Reading…' : 'Read text (OCR)'}
                </button>

                <button
                  type="button"
                  disabled={!isActive || snapshot.telemetry.cloudAnalysisActive}
                  onClick={() =>
                    void visionOrchestrator.analyzeCurrentFrameWithCloud(
                      'Describe what is clearly visible in this frame, including layout and any notable details.',
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3.5 py-1.5 text-[12px] font-medium text-[#050507] hover:bg-white disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {snapshot.telemetry.cloudAnalysisActive ? 'Analysing…' : 'Analyse snapshot'}
                </button>
              </div>
            </div>

            {/* Visual Q&A Bar */}
            <form
              onSubmit={(e) => void handleAsk(e)}
              className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span className="font-medium text-[#F2F2F5]">Ask JARVIS about this view</span>
                <label className="inline-flex items-center gap-2 text-[#8B8B96] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.periodicCloudAnalysis}
                    onChange={(e) =>
                      visionOrchestrator.updateSettings({
                        periodicCloudAnalysis: e.target.checked,
                      })
                    }
                  />
                  Periodic cloud check ({settings.periodicCloudIntervalSec}s, opt-in)
                </label>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder='e.g. "How many cups do you see?" or "Explain what is on my desk"'
                  className="flex-1 rounded-xl border border-white/[0.08] bg-[#050507] px-3.5 py-2 text-[13px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
                />
                <button
                  type="submit"
                  disabled={!question.trim() || !isActive}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#7C3AED] px-4 py-2 text-[12px] font-medium text-white hover:bg-[#6D28D9] disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  Ask
                </button>
              </div>

              {localAnswer && (
                <div className="rounded-xl border border-white/[0.06] bg-[#07070B] p-3 text-[12px] text-[#C4B5FD]">
                  <span className="font-medium text-[#EDE9FE]">Local detection: </span>
                  {localAnswer}
                </div>
              )}

              {state.cloudError && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[12px] text-amber-200">
                  {state.cloudError}
                </div>
              )}

              {state.lastCloudAnalysis && (
                <div className="rounded-xl border border-[#7C3AED]/25 bg-[#120F1D] p-3.5 text-[13px] text-[#F2F2F5] space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#A78BFA]">
                    <span>OpenRouter Vision · {state.lastCloudAnalysis.model}</span>
                    {onSaveSummaryToMemory && (
                      <button
                        type="button"
                        onClick={() => handleSaveToMemory(state.lastCloudAnalysis!.text)}
                        className="inline-flex items-center gap-1 text-[#C4B5FD] hover:text-white"
                      >
                        <Bookmark className="h-3 w-3" />
                        Save to memory
                      </button>
                    )}
                  </div>
                  <p className="leading-relaxed whitespace-pre-wrap">
                    {state.lastCloudAnalysis.text}
                  </p>
                </div>
              )}
            </form>
          </div>

          {/* Right: Structured Inspector Tabs */}
          <div className="flex flex-col rounded-2xl border border-white/[0.07] bg-[#0B0B0F] overflow-hidden h-fit">
            <div className="flex flex-wrap gap-1 border-b border-white/[0.06] p-1.5">
              {(
                [
                  { key: 'scene', label: 'Scene' },
                  { key: 'objects', label: `Objects (${snapshot.objects.length})` },
                  { key: 'ocr', label: 'OCR' },
                  { key: 'codes', label: `Codes (${snapshot.codes.length})` },
                  { key: 'memory', label: `Session (${state.visualMemory.length})` },
                ] as const
              ).map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setActiveInspectorTab(t.key)}
                  className={`rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                    activeInspectorTab === t.key
                      ? 'bg-[#1A1A26] text-[#F2F2F5]'
                      : 'text-[#8B8B96] hover:text-[#F2F2F5]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="p-4 space-y-4 max-h-[580px] overflow-y-auto text-[12px]">
              {/* SCENE & COLOURS */}
              {activeInspectorTab === 'scene' && (
                <div className="space-y-4">
                  <div>
                    <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">
                      Environment summary
                    </div>
                    <p className="mt-1.5 text-[13px] leading-relaxed text-[#E4E4EA]">
                      {snapshot.scene?.description ??
                        'Start the camera to build a grounded local description.'}
                    </p>
                    {snapshot.scene && (
                      <p className="mt-1 text-[11px] text-[#8B8B96]">
                        Hint: {snapshot.scene.environmentHint} · {snapshot.scene.lighting}
                      </p>
                    )}
                  </div>

                  {snapshot.scene && snapshot.scene.relations.length > 0 && (
                    <div className="border-t border-white/[0.06] pt-3">
                      <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A] mb-1.5">
                        Spatial relations
                      </div>
                      <ul className="space-y-1 text-[#C4C4CE]">
                        {snapshot.scene.relations.map((rel, idx) => (
                          <li key={idx}>
                            {rel.subject}{' '}
                            <span className="text-[#A78BFA]">{rel.relation}</span> {rel.object}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {snapshot.colorShape && (
                    <div className="border-t border-white/[0.06] pt-3 space-y-2.5">
                      <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">
                        Dominant colours &amp; texture ({snapshot.colorShape.textureHint})
                      </div>
                      <div className="space-y-1.5">
                        {snapshot.colorShape.dominantColors.map((sw) => (
                          <div key={sw.hex} className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span
                                className="h-3.5 w-3.5 rounded-sm border border-white/15 shrink-0"
                                style={{ backgroundColor: sw.hex }}
                              />
                              <span className="text-[#E4E4EA]">{sw.name}</span>
                              <span className="font-mono text-[11px] text-[#6E6E7A]">{sw.hex}</span>
                            </div>
                            <span className="font-mono text-[#8B8B96]">{sw.percentage}%</span>
                          </div>
                        ))}
                      </div>
                      {snapshot.colorShape.shapes.length > 0 && (
                        <div className="text-[11px] text-[#8B8B96]">
                          Shapes: {snapshot.colorShape.shapes.map((s) => s.shape).join(', ')}
                        </div>
                      )}
                    </div>
                  )}

                  {snapshot.recentChanges.length > 0 && (
                    <div className="border-t border-white/[0.06] pt-3">
                      <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A] mb-1.5">
                        Recent scene changes
                      </div>
                      <ul className="space-y-1 text-[#A1A1AA]">
                        {snapshot.recentChanges.slice(0, 6).map((ch) => (
                          <li key={ch.id} className="flex justify-between gap-2">
                            <span>{ch.summary}</span>
                            <span className="font-mono text-[10px] text-[#5C5C66] shrink-0">
                              {ch.timestampIso.slice(11, 19)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* OBJECTS & FACES/POSE */}
              {activeInspectorTab === 'objects' && (
                <div className="space-y-3">
                  {snapshot.objects.length === 0 ? (
                    <p className="text-[#8B8B96]">No tracked objects in the current frame.</p>
                  ) : (
                    snapshot.objects.map((o) => (
                      <div
                        key={o.trackId ?? o.id}
                        className="rounded-xl border border-white/[0.06] bg-[#07070B] p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium capitalize text-[#F2F2F5]">{o.label}</span>
                          <span className="font-mono text-[#C4B5FD]">
                            {Math.round(o.confidence * 100)}%
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-[#8B8B96]">
                          ID: {o.trackId ?? 'raw'} · {o.positionLabel} · {o.movementState ?? 'seen'} (
                          {o.movementDirection ?? 'still'}) · {Math.round(o.relativeSize * 100)}% area
                        </div>
                      </div>
                    ))
                  )}

                  {snapshot.faces.length > 0 && (
                    <div className="border-t border-white/[0.06] pt-3 space-y-2">
                      <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">
                        Faces (no identity recognition)
                      </div>
                      {snapshot.faces.map((f) => (
                        <div
                          key={f.id}
                          className="rounded-xl border border-white/[0.06] bg-[#07070B] p-3 text-[#C4C4CE]"
                        >
                          <div className="font-medium text-[#F2F2F5]">
                            {f.headDirection}{' '}
                            {f.partiallyObscured && (
                              <span className="text-amber-300 text-[11px]">(partially obscured)</span>
                            )}
                          </div>
                          {f.topExpression && (
                            <div className="mt-1 text-[11px] text-[#8B8B96]">
                              Possible visual cue: {f.topExpression.label} (~
                              {Math.round(f.topExpression.score * 100)}%, uncertain)
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {snapshot.poses.length > 0 && (
                    <div className="border-t border-white/[0.06] pt-3 space-y-2">
                      <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">
                        Body pose
                      </div>
                      {snapshot.poses.map((p) => (
                        <div
                          key={p.id}
                          className="rounded-xl border border-white/[0.06] bg-[#07070B] p-3"
                        >
                          <div className="text-[#F2F2F5] font-medium">{p.activityEstimate}</div>
                          <div className="text-[11px] text-[#8B8B96]">
                            Orientation: {p.bodyOrientation} · {p.keyPointsPresent}/33 landmarks ·
                            confidence: {p.activityConfidence}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* OCR */}
              {activeInspectorTab === 'ocr' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <select
                      aria-label="OCR language"
                      value={settings.ocrLanguage}
                      onChange={(e) =>
                        visionOrchestrator.updateSettings({ ocrLanguage: e.target.value })
                      }
                      className="rounded-lg border border-white/[0.1] bg-[#14141B] px-2.5 py-1.5 text-[12px] text-[#F2F2F5]"
                    >
                      <option value="eng">English (eng)</option>
                      <option value="hin">Hindi (hin)</option>
                      <option value="eng+hin">English + Hindi</option>
                    </select>
                    <button
                      type="button"
                      disabled={!isActive || state.ocrRunning}
                      onClick={() => void visionOrchestrator.runOcrSnapshot()}
                      className="rounded-lg bg-[#7C3AED] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#6D28D9] disabled:opacity-50"
                    >
                      {state.ocrRunning ? 'Scanning…' : 'Scan frame'}
                    </button>
                  </div>

                  {state.ocrError && (
                    <p className="text-red-300 text-[12px]">{state.ocrError}</p>
                  )}

                  {state.ocrResult ? (
                    <div className="space-y-3 rounded-xl border border-white/[0.06] bg-[#07070B] p-3.5">
                      <div className="flex items-center justify-between text-[11px] text-[#8B8B96]">
                        <span>
                          {state.ocrResult.wordCount} words · {state.ocrResult.confidence}% conf. ·{' '}
                          {state.ocrResult.elapsedMs} ms
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopy('ocr', state.ocrResult!.text)}
                          className="inline-flex items-center gap-1 text-[#C4B5FD] hover:text-white"
                        >
                          {copiedId === 'ocr' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          Copy
                        </button>
                      </div>
                      <pre className="whitespace-pre-wrap font-sans text-[12px] leading-relaxed text-[#E4E4EA] max-h-60 overflow-y-auto">
                        {state.ocrResult.text || '(No legible text found)'}
                      </pre>
                      {state.ocrResult.possibleTables.length > 0 && (
                        <div className="border-t border-white/[0.06] pt-2 text-[11px] text-[#A1A1AA]">
                          Detected {state.ocrResult.possibleTables.length} possible table rows.
                        </div>
                      )}
                      {onSaveSummaryToMemory && state.ocrResult.text && (
                        <button
                          type="button"
                          onClick={() =>
                            handleSaveToMemory(`OCR capture: ${state.ocrResult!.text.slice(0, 320)}`)
                          }
                          className="inline-flex items-center gap-1 text-[11px] text-[#C4B5FD] hover:text-white"
                        >
                          <Bookmark className="h-3 w-3" />
                          Explicitly save excerpt to memory
                        </button>
                      )}
                    </div>
                  ) : (
                    <p className="text-[#8B8B96]">
                      Hold text steady in front of the camera and click Scan frame. Text is never saved automatically.
                    </p>
                  )}
                </div>
              )}

              {/* QR & BARCODES */}
              {activeInspectorTab === 'codes' && (
                <div className="space-y-3">
                  {snapshot.codes.length === 0 ? (
                    <div className="flex items-start gap-2 text-[#8B8B96]">
                      <QrCode className="h-4 w-4 shrink-0 mt-0.5 text-[#6E6E7A]" />
                      <span>No QR codes or barcodes currently visible. Links are never opened automatically.</span>
                    </div>
                  ) : (
                    snapshot.codes.map((code) => (
                      <div
                        key={code.id}
                        className="rounded-xl border border-white/[0.08] bg-[#07070B] p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-mono text-[#FBBF24]">{code.format}</span>
                          <button
                            type="button"
                            onClick={() => handleCopy(code.id, code.rawValue)}
                            className="inline-flex items-center gap-1 text-[#C4B5FD] hover:text-white"
                          >
                            {copiedId === code.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                            Copy
                          </button>
                        </div>
                        <div className="break-all text-[#E4E4EA]">{code.rawValue}</div>
                        {code.securityWarnings.length > 0 && (
                          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-200 space-y-0.5">
                            {code.securityWarnings.map((w, i) => (
                              <div key={i} className="flex items-start gap-1.5">
                                <AlertTriangle className="h-3 w-3 mt-0.5 shrink-0" />
                                <span>{w}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {code.safeUrl && (
                          <a
                            href={code.safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-block text-[11px] text-[#A78BFA] underline underline-offset-2 hover:text-white"
                          >
                            Open manually after reviewing
                          </a>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* TEMPORARY VISUAL MEMORY */}
              {activeInspectorTab === 'memory' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#8B8B96]">
                    <span className="inline-flex items-center gap-1">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-300" />
                      Temporary text-only session notes
                    </span>
                    {state.visualMemory.length > 0 && (
                      <button
                        type="button"
                        onClick={() => visionOrchestrator.clearVisualMemory(false)}
                        className="inline-flex items-center gap-1 text-red-300 hover:text-red-200"
                      >
                        <Trash2 className="h-3 w-3" />
                        Clear
                      </button>
                    )}
                  </div>

                  {state.visualMemory.length === 0 ? (
                    <p className="text-[#8B8B96]">
                      No visual session notes yet. Raw images are never stored here.
                    </p>
                  ) : (
                    state.visualMemory.map((entry) => (
                      <div
                        key={entry.id}
                        className="rounded-xl border border-white/[0.06] bg-[#07070B] p-3 space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-[10px] text-[#6E6E7A]">
                          <span>
                            {entry.timestampIso.slice(11, 19)} · {entry.source}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => visionOrchestrator.togglePinVisualMemory(entry.id)}
                              className={entry.userPinned ? 'text-[#C4B5FD]' : 'hover:text-white'}
                            >
                              {entry.userPinned ? 'Pinned' : 'Pin'}
                            </button>
                            {onSaveSummaryToMemory && (
                              <button
                                type="button"
                                onClick={() => handleSaveToMemory(entry.summary)}
                                className="hover:text-white"
                              >
                                Save
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="text-[12px] text-[#E4E4EA] leading-relaxed">{entry.summary}</p>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
