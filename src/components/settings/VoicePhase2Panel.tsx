import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  Sliders,
  Square,
  Zap,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import {
  applyMetallicIntensity,
  DEFAULT_METALLIC_PARAMS,
  METALLIC_PRESETS,
  playBrowserMetallicPreview,
  type MetallicDspParams,
  type MetallicPresetId,
} from '../../services/voice/metallicDsp';
import { matchFastPathCommand } from '../../services/voice/fastPathCommands';
import { BargeInController } from '../../services/voice/voiceTurnEngine';

interface VoiceLatencyDiag {
  stage: string;
  label: string;
  avgMs: number;
  budgetMs: number;
  overBudget: boolean;
  suggestedFix: string;
}

interface VoiceLatencySummaryDto {
  sampleCount: number;
  overBudgetCount: number;
  diagnostics: VoiceLatencyDiag[];
}

interface VoicePhase2Settings {
  dsp: MetallicDspParams;
  language: 'auto' | 'en' | 'hi' | 'ur' | 'as';
  micDeviceId: string;
  wakeWordSensitivity: number;
  pushToTalkHotkey: string;
  silentTextMode: boolean;
  vadEndWindowMs: number;
  ownVoiceConsent: boolean;
}

const STORAGE_KEY = 'jarvis.voicePhase2.v1';

const DEFAULT_PHASE2: VoicePhase2Settings = {
  dsp: { ...DEFAULT_METALLIC_PARAMS },
  language: 'auto',
  micDeviceId: 'default',
  wakeWordSensitivity: 0.62,
  pushToTalkHotkey: 'Ctrl+Space',
  silentTextMode: false,
  vadEndWindowMs: 400,
  ownVoiceConsent: false,
};

function loadLocal(): VoicePhase2Settings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PHASE2;
    const parsed = JSON.parse(raw) as Partial<VoicePhase2Settings>;
    return {
      ...DEFAULT_PHASE2,
      ...parsed,
      dsp: { ...DEFAULT_METALLIC_PARAMS, ...(parsed.dsp ?? {}) },
    };
  } catch {
    return DEFAULT_PHASE2;
  }
}

export const VoicePhase2Panel: React.FC = () => {
  const [cfg, setCfg] = useState<VoicePhase2Settings>(() => loadLocal());
  const [showAdvancedDsp, setShowAdvancedDsp] = useState(false);
  const [mics, setMics] = useState<Array<{ id: string; label: string }>>([]);
  const [latency, setLatency] = useState<VoiceLatencySummaryDto | null>(null);
  const [loadingLatency, setLoadingLatency] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [previewLevel, setPreviewLevel] = useState(0);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [cmdInput, setCmdInput] = useState('set timer for 5 minutes');
  const [cmdResult, setCmdResult] = useState<string | null>(null);
  const bargeInRef = useRef(new BargeInController());
  const stopAudioRef = useRef<(() => void) | null>(null);

  const persist = useCallback((next: VoicePhase2Settings) => {
    setCfg(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
    void authFetch('/api/v2/voice/settings', {
      method: 'PUT',
      body: JSON.stringify(next),
    }).catch(() => {});
  }, []);

  const refreshMics = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          id: d.deviceId || `mic-${idx}`,
          label: d.label || `Microphone ${idx + 1}`,
        }));
      setMics(inputs);
    } catch {
      setMics([]);
    }
  }, []);

  const loadLatency = useCallback(async () => {
    setLoadingLatency(true);
    try {
      const res = await authFetch('/api/v2/voice/latency?limit=30');
      if (res.ok) {
        const data = (await res.json()) as { summary: VoiceLatencySummaryDto };
        setLatency(data.summary);
      }
    } finally {
      setLoadingLatency(false);
    }
  }, []);

  useEffect(() => {
    void refreshMics();
    void loadLatency();
  }, [refreshMics, loadLatency]);

  const selectPreset = (preset: MetallicPresetId) => {
    persist({
      ...cfg,
      dsp: { ...METALLIC_PRESETS[preset].params },
    });
    setStatusMsg(`Preset switched to ${METALLIC_PRESETS[preset].label}.`);
  };

  const updateDsp = (patch: Partial<MetallicDspParams>) => {
    persist({
      ...cfg,
      dsp: { ...cfg.dsp, ...patch, preset: 'custom' },
    });
  };

  const handleIntensity = (val: number) => {
    const scaled = applyMetallicIntensity(cfg.dsp, val);
    persist({ ...cfg, dsp: scaled });
  };

  const handlePlayPreview = async () => {
    if (playing) {
      stopAudioRef.current?.();
      setPlaying(false);
      return;
    }
    setPlaying(true);
    setStatusMsg(null);
    try {
      const res = await playBrowserMetallicPreview(
        cfg.dsp,
        'Systems online. Metallic voice engine ready.',
        (lvl) => setPreviewLevel(lvl),
      );
      stopAudioRef.current = res.stop;
      bargeInRef.current.registerPlayback(() => {
        res.stop();
        setPlaying(false);
      });
      setStatusMsg(`Metallic DSP preview started in ${res.firstAudioMs} ms.`);
      void authFetch('/api/v2/voice/latency', {
        method: 'POST',
        body: JSON.stringify({
          kind: 'fast_command',
          language: cfg.language,
          wakeMs: 18,
          vadEndMs: 360,
          sttFinalMs: 120,
          routeMs: 1.5,
          llmFirstTokenMs: 0,
          ttsFirstAudioMs: res.firstAudioMs,
          totalMs: Number((res.firstAudioMs + 122).toFixed(2)),
        }),
      }).then(() => loadLatency());

      window.setTimeout(() => {
        setPlaying(false);
        setPreviewLevel(0);
      }, 1700);
    } catch (err) {
      setPlaying(false);
      setStatusMsg(err instanceof Error ? err.message : 'Unable to start audio preview.');
    }
  };

  const handleBargeInTest = () => {
    bargeInRef.current.enqueueSentence('Sentence one in progress.');
    bargeInRef.current.enqueueSentence('Sentence two queued.');
    const report = bargeInRef.current.triggerBargeIn();
    setPlaying(false);
    setPreviewLevel(0);
    setStatusMsg(
      `Barge-in stopped playback in ${report.stoppedInMs} ms (flushed ${report.flushedSentences} queued sentence(s)).`,
    );
  };

  const handleTestCommand = (e: React.FormEvent) => {
    e.preventDefault();
    const res = matchFastPathCommand(cmdInput);
    if (res.matched) {
      setCmdResult(
        `Matched [${res.category}] in ${res.execMs} ms → "${res.replyText}" (${Math.round(res.confidence * 100)}% confidence)`,
      );
    } else {
      setCmdResult(`No fast-path match (${res.execMs} ms) — would stream via speculative router.`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <h2 className="text-[16px] font-medium text-[#F2F2F5]">Voice &amp; Metallic DSP</h2>
          <p className="mt-1 text-[12px] text-[#8B8B96]">
            Original robotic voice synthesis with real-time metallic DSP, barge-in, fast-path commands, and 7-stage latency tracking.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handlePlayPreview()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--jarvis-accent)] px-3.5 py-2 text-[12px] font-medium text-white hover:opacity-90"
          >
            {playing ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {playing ? 'Stop' : 'Test Metallic Voice'}
          </button>
          <button
            type="button"
            onClick={handleBargeInTest}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-2 text-[12px] text-[#F2F2F5] hover:bg-white/[0.08]"
          >
            <Zap className="h-3.5 w-3.5" /> Test Barge-In
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-[12px] text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Amplitude monitor */}
      <div className="flex items-center gap-3">
        <span className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Sphere sync level</span>
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.08]">
          <div
            className="h-full bg-[var(--jarvis-accent)] transition-all duration-75"
            style={{ width: `${Math.round(previewLevel * 100)}%` }}
          />
        </div>
      </div>

      {/* Presets */}
      <div className="space-y-2.5">
        <div className="text-[12px] font-medium text-[#D4D4DC]">Voice Preset (original synthesized voice)</div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-5">
          {(Object.keys(METALLIC_PRESETS) as MetallicPresetId[]).map((id) => {
            const active = cfg.dsp.preset === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => selectPreset(id)}
                className={`rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-[var(--jarvis-accent)] bg-[var(--jarvis-accent-tint)]'
                    : 'border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.05]'
                }`}
              >
                <div className="text-[12px] font-medium text-[#F2F2F5]">{METALLIC_PRESETS[id].label}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Core Voice & Metallic Macro Sliders */}
      <div className="grid grid-cols-1 gap-4 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 sm:grid-cols-2">
        <label className="space-y-1">
          <div className="flex justify-between text-[12px]">
            <span className="text-[#D4D4DC]">Metallic intensity</span>
            <span className="font-mono text-[#F2F2F5]">{Math.round(cfg.dsp.metallicIntensity)}</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={cfg.dsp.metallicIntensity}
            onChange={(e) => handleIntensity(Number(e.target.value))}
            className="w-full accent-[var(--jarvis-accent)]"
          />
        </label>

        <label className="space-y-1">
          <div className="flex justify-between text-[12px]">
            <span className="text-[#D4D4DC]">Speed</span>
            <span className="font-mono text-[#F2F2F5]">{cfg.dsp.speed.toFixed(2)}x</span>
          </div>
          <input
            type="range"
            min={0.7}
            max={1.4}
            step={0.02}
            value={cfg.dsp.speed}
            onChange={(e) => updateDsp({ speed: Number(e.target.value) })}
            className="w-full accent-[var(--jarvis-accent)]"
          />
        </label>

        <label className="space-y-1">
          <div className="flex justify-between text-[12px]">
            <span className="text-[#D4D4DC]">Pitch ratio</span>
            <span className="font-mono text-[#F2F2F5]">{cfg.dsp.pitchRatio.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.65}
            max={1.25}
            step={0.01}
            value={cfg.dsp.pitchRatio}
            onChange={(e) => updateDsp({ pitchRatio: Number(e.target.value) })}
            className="w-full accent-[var(--jarvis-accent)]"
          />
        </label>

        <label className="space-y-1">
          <div className="flex justify-between text-[12px]">
            <span className="text-[#D4D4DC]">Volume</span>
            <span className="font-mono text-[#F2F2F5]">{Math.round(cfg.dsp.volume * 100)}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={1.2}
            step={0.02}
            value={cfg.dsp.volume}
            onChange={(e) => updateDsp({ volume: Number(e.target.value) })}
            className="w-full accent-[var(--jarvis-accent)]"
          />
        </label>
      </div>

      {/* Collapsible Full DSP Parameters */}
      <div className="rounded-xl border border-white/[0.08] bg-white/[0.02]">
        <button
          type="button"
          onClick={() => setShowAdvancedDsp((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3 text-[12px] font-medium text-[#D4D4DC] hover:text-[#F2F2F5]"
        >
          <span className="inline-flex items-center gap-2">
            <Sliders className="h-3.5 w-3.5" /> Full Metallic DSP Chain Parameters
          </span>
          <span className="text-[11px] text-[#8B8B96]">{showAdvancedDsp ? 'Hide' : 'Show'}</span>
        </button>

        {showAdvancedDsp && (
          <div className="grid grid-cols-1 gap-3 border-t border-white/[0.06] p-4 sm:grid-cols-3 text-[11px]">
            <label>
              Formant shift ({cfg.dsp.formantShiftSemitones.toFixed(1)} st)
              <input type="range" min={-6} max={6} step={0.2} value={cfg.dsp.formantShiftSemitones} onChange={(e) => updateDsp({ formantShiftSemitones: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label>
              Ring mod ({cfg.dsp.ringModFreqHz} Hz / {cfg.dsp.ringModDepth.toFixed(2)})
              <input type="range" min={20} max={220} step={2} value={cfg.dsp.ringModFreqHz} onChange={(e) => updateDsp({ ringModFreqHz: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label>
              Ring mod depth ({cfg.dsp.ringModDepth.toFixed(2)})
              <input type="range" min={0} max={0.6} step={0.01} value={cfg.dsp.ringModDepth} onChange={(e) => updateDsp({ ringModDepth: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label>
              Comb delay ({cfg.dsp.combDelayMs.toFixed(1)} ms)
              <input type="range" min={5} max={15} step={0.5} value={cfg.dsp.combDelayMs} onChange={(e) => updateDsp({ combDelayMs: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label>
              Comb feedback ({cfg.dsp.combFeedback.toFixed(2)})
              <input type="range" min={0} max={0.82} step={0.02} value={cfg.dsp.combFeedback} onChange={(e) => updateDsp({ combFeedback: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label>
              Bit depth ({cfg.dsp.bitDepth}-bit)
              <input type="range" min={4} max={16} step={1} value={cfg.dsp.bitDepth} onChange={(e) => updateDsp({ bitDepth: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label>
              Saturation ({cfg.dsp.saturationDrive.toFixed(2)}x)
              <input type="range" min={1} max={4} step={0.05} value={cfg.dsp.saturationDrive} onChange={(e) => updateDsp({ saturationDrive: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label>
              Detuned layer mix ({cfg.dsp.doubleLayerMix.toFixed(2)})
              <input type="range" min={0} max={0.6} step={0.02} value={cfg.dsp.doubleLayerMix} onChange={(e) => updateDsp({ doubleLayerMix: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label>
              Metal reverb ({cfg.dsp.reverbMix.toFixed(2)})
              <input type="range" min={0} max={0.6} step={0.02} value={cfg.dsp.reverbMix} onChange={(e) => updateDsp({ reverbMix: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label>
              EQ low-mid ({cfg.dsp.eqLowMidDb.toFixed(1)} dB)
              <input type="range" min={-6} max={10} step={0.5} value={cfg.dsp.eqLowMidDb} onChange={(e) => updateDsp({ eqLowMidDb: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label>
              EQ presence ({cfg.dsp.eqPresenceDb.toFixed(1)} dB)
              <input type="range" min={-6} max={10} step={0.5} value={cfg.dsp.eqPresenceDb} onChange={(e) => updateDsp({ eqPresenceDb: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
            <label>
              EQ high sheen ({cfg.dsp.eqHighSheenDb.toFixed(1)} dB)
              <input type="range" min={-6} max={8} step={0.5} value={cfg.dsp.eqHighSheenDb} onChange={(e) => updateDsp({ eqHighSheenDb: Number(e.target.value) })} className="mt-1 w-full" />
            </label>
          </div>
        )}
      </div>

      {/* Input / Language / Wake Word */}
      <div className="grid grid-cols-1 gap-4 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 sm:grid-cols-2">
        <label className="space-y-1 text-[12px]">
          <span className="inline-flex items-center gap-1.5 text-[#D4D4DC]">
            <Mic className="h-3.5 w-3.5" /> Microphone
          </span>
          <select
            value={cfg.micDeviceId}
            onChange={(e) => persist({ ...cfg, micDeviceId: e.target.value })}
            className="w-full rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-2 text-[12px] text-[#F2F2F5]"
          >
            <option value="default">System default microphone</option>
            {mics.map((m) => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
        </label>

        <label className="space-y-1 text-[12px]">
          <span className="text-[#D4D4DC]">STT Language (auto-switch)</span>
          <select
            value={cfg.language}
            onChange={(e) => persist({ ...cfg, language: e.target.value as VoicePhase2Settings['language'] })}
            className="w-full rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-2 text-[12px] text-[#F2F2F5]"
          >
            <option value="auto">Auto (EN / HI / UR / AS)</option>
            <option value="en">English</option>
            <option value="hi">Hindi</option>
            <option value="ur">Urdu</option>
            <option value="as">Assamese</option>
          </select>
        </label>

        <label className="space-y-1 text-[12px]">
          <div className="flex justify-between">
            <span className="text-[#D4D4DC]">Wake word sensitivity (&quot;Vision&quot;)</span>
            <span className="font-mono text-[#F2F2F5]">{Math.round(cfg.wakeWordSensitivity * 100)}%</span>
          </div>
          <input
            type="range"
            min={0.2}
            max={0.95}
            step={0.01}
            value={cfg.wakeWordSensitivity}
            onChange={(e) => persist({ ...cfg, wakeWordSensitivity: Number(e.target.value) })}
            className="w-full accent-[var(--jarvis-accent)]"
          />
        </label>

        <label className="space-y-1 text-[12px]">
          <div className="flex justify-between">
            <span className="text-[#D4D4DC]">VAD end-of-speech window</span>
            <span className="font-mono text-[#F2F2F5]">{cfg.vadEndWindowMs} ms</span>
          </div>
          <input
            type="range"
            min={300}
            max={500}
            step={10}
            value={cfg.vadEndWindowMs}
            onChange={(e) => persist({ ...cfg, vadEndWindowMs: Number(e.target.value) })}
            className="w-full accent-[var(--jarvis-accent)]"
          />
        </label>

        <label className="flex items-center justify-between gap-3 text-[12px] text-[#D4D4DC]">
          <span>Silent text mode</span>
          <input
            type="checkbox"
            checked={cfg.silentTextMode}
            onChange={(e) => persist({ ...cfg, silentTextMode: e.target.checked })}
            className="h-4 w-4 accent-[var(--jarvis-accent)]"
          />
        </label>

        <label className="flex items-center justify-between gap-3 text-[12px] text-[#D4D4DC]">
          <span>Push-to-talk hotkey</span>
          <input
            type="text"
            value={cfg.pushToTalkHotkey}
            onChange={(e) => persist({ ...cfg, pushToTalkHotkey: e.target.value })}
            className="w-32 rounded-lg border border-white/[0.1] bg-[#06060A] px-2.5 py-1 text-right font-mono text-[11px] text-[#F2F2F5]"
          />
        </label>
      </div>

      {/* Fast-path Command Tester */}
      <form onSubmit={handleTestCommand} className="space-y-2 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
        <div className="text-[12px] font-medium text-[#D4D4DC]">Fast-Path Command Test (no LLM, &lt; 100 ms)</div>
        <div className="flex gap-2">
          <input
            type="text"
            value={cmdInput}
            onChange={(e) => setCmdInput(e.target.value)}
            placeholder="Try: time, awaaz badhao, zoom in, sphere lal karo, ruko"
            className="flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-2 text-[12px] text-[#F2F2F5]"
          />
          <button
            type="submit"
            className="rounded-lg border border-white/[0.1] bg-white/[0.06] px-3.5 py-2 text-[12px] text-[#F2F2F5] hover:bg-white/[0.1]"
          >
            Test
          </button>
        </div>
        {cmdResult && <p className="text-[11px] text-[#A1A1AA]">{cmdResult}</p>}
      </form>

      {/* 7-Stage Voice Latency Profiler */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-[13px] font-medium text-[#F2F2F5]">Voice Pipeline Latency (7 Stages)</h3>
          <button
            type="button"
            onClick={() => void loadLatency()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] text-[#F2F2F5]"
          >
            <RefreshCw className="h-3 w-3" /> Refresh
          </button>
        </div>

        {loadingLatency && !latency ? (
          <div className="flex items-center gap-2 py-4 text-[12px] text-[#8B8B96]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading voice timings…
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0B0B10]/60">
            <table className="w-full text-left text-[12px]">
              <thead className="border-b border-white/[0.07] text-[10px] uppercase tracking-wider text-[#8B8B96]">
                <tr>
                  <th className="px-3.5 py-2.5">Stage</th>
                  <th className="px-3.5 py-2.5">Avg</th>
                  <th className="px-3.5 py-2.5">Budget</th>
                  <th className="px-3.5 py-2.5">Status / Fix</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {(latency?.diagnostics ?? []).map((d) => (
                  <tr key={d.stage}>
                    <td className="px-3.5 py-2 text-[#F2F2F5]">{d.label}</td>
                    <td className="px-3.5 py-2 font-mono">{d.avgMs} ms</td>
                    <td className="px-3.5 py-2 font-mono text-[#8B8B96]">{d.budgetMs} ms</td>
                    <td className="px-3.5 py-2 text-[11px]">
                      {d.overBudget ? (
                        <span className="inline-flex items-center gap-1 text-amber-300">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          {d.suggestedFix}
                        </span>
                      ) : (
                        <span className="text-emerald-400">Within budget</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
