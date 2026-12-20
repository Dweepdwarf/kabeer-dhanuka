import React, { useCallback, useEffect, useState } from 'react';
import {
  Clapperboard,
  Film,
  FolderPlus,
  Loader2,
  Music2,
  Plus,
  RefreshCw,
  Scissors,
  Sparkles,
  Upload,
  Volume2,
  AlertCircle,
  CheckCircle2,
  Info,
} from 'lucide-react';
import { optionalAuthHeaders } from '../lib/firebase';
import type { MediaCapabilitySummary } from '../types/multiBrain';

interface MediaAsset {
  id: string;
  filename: string;
  kind: 'video' | 'audio' | 'image' | 'subtitle';
  sizeBytes: number;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  codec: string | null;
  createdAtIso: string;
  source: 'upload' | 'ffmpeg_export' | 'generated_test';
}

interface CreativeProject {
  id: string;
  name: string;
  brief: string;
  script: string;
  visualPrompt: string;
  storyboard: string[];
  aspectRatio: '16:9' | '9:16' | '1:1' | 'original';
  assets: MediaAsset[];
  editHistory: Array<{
    id: string;
    operation: string;
    inputAssetId: string | null;
    outputAssetId: string | null;
    summary: string;
    elapsedMs: number;
    createdAtIso: string;
  }>;
  estimatedCostUsd: number;
  version: number;
  createdAtIso: string;
  updatedAtIso: string;
}

interface CreativeStatus {
  ffmpeg: { available: boolean; version: string | null; ffprobeAvailable: boolean };
  mediaCapabilities: MediaCapabilitySummary | null;
  creativeBrainModel: string | null;
  audioBrainModel: string | null;
  freeOnlyEnforced: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const CreativeStudioPanel: React.FC = () => {
  const [status, setStatus] = useState<CreativeStatus | null>(null);
  const [projects, setProjects] = useState<CreativeProject[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [newProjectName, setNewProjectName] = useState('');
  const [briefDraft, setBriefDraft] = useState('');
  const [scriptDraft, setScriptDraft] = useState('');
  const [promptDraft, setPromptDraft] = useState('');
  const [aspectDraft, setAspectDraft] = useState<'16:9' | '9:16' | '1:1' | 'original'>('16:9');

  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [trimStart, setTrimStart] = useState(0);
  const [trimDuration, setTrimDuration] = useState(2);
  const [reframeTarget, setReframeTarget] = useState<'16:9' | '9:16' | '1:1'>('9:16');

  const selectedProject = projects.find((p) => p.id === selectedId) ?? null;
  const selectedAsset =
    selectedProject?.assets.find((a) => a.id === selectedAssetId) ??
    selectedProject?.assets[selectedProject.assets.length - 1] ??
    null;

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const [statusRes, projRes] = await Promise.all([
        fetch('/api/creative/status', { headers }),
        fetch('/api/creative/projects', { headers }),
      ]);
      if (statusRes.ok) {
        const s = (await statusRes.json()) as CreativeStatus;
        setStatus(s);
      }
      if (projRes.ok) {
        const p = (await projRes.json()) as { projects: CreativeProject[] };
        setProjects(p.projects);
        setSelectedId((prev) => prev ?? p.projects[0]?.id ?? null);
      }
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to load Creative Studio.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!selectedProject) return;
    setBriefDraft(selectedProject.brief);
    setScriptDraft(selectedProject.script);
    setPromptDraft(selectedProject.visualPrompt);
    setAspectDraft(selectedProject.aspectRatio);
    setSelectedAssetId(selectedProject.assets[selectedProject.assets.length - 1]?.id ?? null);
  }, [selectedProject?.id]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newProjectName.trim();
    if (!name) return;
    setBusy('create');
    setNotice(null);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch('/api/creative/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ name }),
      });
      const data = (await res.json()) as { ok: boolean; project?: CreativeProject; error?: string };
      if (!res.ok || !data.project) throw new Error(data.error || 'Failed to create project.');
      setProjects((prev) => [data.project!, ...prev]);
      setSelectedId(data.project.id);
      setNewProjectName('');
      setNotice({ ok: true, text: `Created project "${data.project.name}".` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to create project.' });
    } finally {
      setBusy(null);
    }
  };

  const handleSaveProject = async () => {
    if (!selectedProject) return;
    setBusy('save');
    setNotice(null);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch(`/api/creative/projects/${selectedProject.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          brief: briefDraft,
          script: scriptDraft,
          visualPrompt: promptDraft,
          aspectRatio: aspectDraft,
        }),
      });
      const data = (await res.json()) as { ok: boolean; project?: CreativeProject; error?: string };
      if (!res.ok || !data.project) throw new Error(data.error || 'Failed to save project.');
      setProjects((prev) => prev.map((p) => (p.id === data.project!.id ? data.project! : p)));
      setNotice({ ok: true, text: `Saved project v${data.project.version}.` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Save failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateSample = async () => {
    if (!selectedProject) return;
    setBusy('sample');
    setNotice(null);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch(`/api/creative/projects/${selectedProject.id}/generate-sample`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ durationSec: 3, width: 640, height: 360 }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        asset?: MediaAsset;
        project?: CreativeProject;
        error?: string;
      };
      if (!res.ok || !data.project) throw new Error(data.error || 'Sample clip failed.');
      setProjects((prev) => prev.map((p) => (p.id === data.project!.id ? data.project! : p)));
      if (data.asset) setSelectedAssetId(data.asset.id);
      setNotice({
        ok: true,
        text: `Generated 3s test clip (${formatBytes(data.asset?.sizeBytes ?? 0)}) via local FFmpeg.`,
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Sample clip failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleUploadFile = async (file: File) => {
    if (!selectedProject) return;
    setBusy('upload');
    setNotice(null);
    try {
      const reader = new FileReader();
      const base64 = await new Promise<string>((resolve, reject) => {
        reader.onload = () => {
          const result = String(reader.result || '');
          const idx = result.indexOf(',');
          resolve(idx >= 0 ? result.slice(idx + 1) : result);
        };
        reader.onerror = () => reject(new Error('Failed to read file.'));
        reader.readAsDataURL(file);
      });
      const kind: MediaAsset['kind'] = file.type.startsWith('audio')
        ? 'audio'
        : file.type.startsWith('image')
          ? 'image'
          : file.name.endsWith('.srt')
            ? 'subtitle'
            : 'video';
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch(`/api/creative/projects/${selectedProject.id}/assets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ filename: file.name, dataBase64: base64, kind }),
      });
      const data = (await res.json()) as {
        ok: boolean;
        asset?: MediaAsset;
        project?: CreativeProject;
        error?: string;
      };
      if (!res.ok || !data.project) throw new Error(data.error || 'Upload failed.');
      setProjects((prev) => prev.map((p) => (p.id === data.project!.id ? data.project! : p)));
      if (data.asset) setSelectedAssetId(data.asset.id);
      setNotice({ ok: true, text: `Imported ${file.name} (${formatBytes(data.asset?.sizeBytes ?? 0)}).` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Upload failed.' });
    } finally {
      setBusy(null);
    }
  };

  const runEdit = async (
    label: string,
    payload: Record<string, unknown>,
  ) => {
    if (!selectedProject) return;
    setBusy(label);
    setNotice(null);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch(`/api/creative/projects/${selectedProject.id}/edit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        ok: boolean;
        asset?: MediaAsset;
        project?: CreativeProject;
        summary?: string;
        elapsedMs?: number;
        error?: string;
      };
      if (!res.ok || !data.project) throw new Error(data.error || 'FFmpeg edit failed.');
      setProjects((prev) => prev.map((p) => (p.id === data.project!.id ? data.project! : p)));
      if (data.asset) setSelectedAssetId(data.asset.id);
      setNotice({ ok: true, text: `${data.summary || label} (${data.elapsedMs ?? 0} ms)` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'FFmpeg edit failed.' });
    } finally {
      setBusy(null);
    }
  };

  const videoAssets = selectedProject?.assets.filter((a) => a.kind === 'video') ?? [];

  return (
    <div className="h-full overflow-y-auto bg-[#050507] px-6 py-8 md:px-10">
      <div className="mx-auto max-w-[1140px] space-y-6">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.06] pb-6">
          <div>
            <div className="flex items-center gap-2.5">
              <Clapperboard className="h-5 w-5 text-violet-400" />
              <h1 className="text-[24px] font-medium tracking-[-0.02em] text-[#F2F2F5]">
                Creative Studio
              </h1>
            </div>
            <p className="mt-1.5 max-w-[68ch] text-[13.5px] text-[#8B8B96]">
              Local creative workspace with verified FFmpeg video/audio editing, project briefs, scripts, and honest OpenRouter media-generation capability discovery.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`rounded-lg border px-3 py-1.5 text-[12px] ${
                status?.ffmpeg.available
                  ? 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-300'
                  : 'border-amber-500/25 bg-amber-500/[0.06] text-amber-300'
              }`}
            >
              {status?.ffmpeg.available
                ? `FFmpeg ${status.ffmpeg.version ?? 'ready'}`
                : 'FFmpeg unavailable'}
            </span>
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0B0B0F] px-3 py-1.5 text-[12px] text-[#D4D4DC] hover:border-white/[0.2]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </header>

        {notice && (
          <div
            className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-[12.5px] ${
              notice.ok
                ? 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-200'
                : 'border-amber-500/25 bg-amber-500/[0.06] text-amber-200'
            }`}
          >
            {notice.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            )}
            <span>{notice.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[280px_1fr]">
          {/* Left column: Projects */}
          <aside className="space-y-4">
            <form onSubmit={handleCreateProject} className="rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-4 space-y-2.5">
              <div className="text-[12px] font-medium text-[#F2F2F5]">New Creative Project</div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  placeholder="Project title…"
                  className="min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-[#050507] px-2.5 py-1.5 text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-violet-500/60"
                />
                <button
                  type="submit"
                  disabled={busy === 'create' || !newProjectName.trim()}
                  className="inline-flex shrink-0 items-center justify-center rounded-lg bg-violet-600 px-2.5 py-1.5 text-white hover:bg-violet-500 disabled:opacity-40"
                >
                  {busy === 'create' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                </button>
              </div>
            </form>

            <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-3 space-y-1.5">
              <div className="px-2 py-1 text-[11px] font-medium uppercase tracking-[0.06em] text-[#6E6E78]">
                Local Workspaces ({projects.length})
              </div>
              {projects.length === 0 ? (
                <div className="px-2 py-4 text-[12px] text-[#6E6E78]">
                  Create a project to store scripts, clips, and verified FFmpeg exports.
                </div>
              ) : (
                projects.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedId(p.id)}
                    className={`w-full rounded-lg px-3 py-2 text-left transition ${
                      p.id === selectedId
                        ? 'bg-violet-600/20 text-[#EDE9FE] border border-violet-500/30'
                        : 'text-[#A1A1AA] hover:bg-white/[0.03] border border-transparent'
                    }`}
                  >
                    <div className="truncate text-[13px] font-medium">{p.name}</div>
                    <div className="mt-0.5 text-[11px] text-[#6E6E78]">
                      v{p.version} · {p.assets.length} media · {p.aspectRatio}
                    </div>
                  </button>
                ))
              )}
            </div>

            {/* Honest OpenRouter Media Capability Status */}
            <div className="rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-4 space-y-3">
              <div className="flex items-center gap-2 text-[12px] font-medium text-[#F2F2F5]">
                <Info className="h-3.5 w-3.5 text-violet-400" />
                Cloud Media Availability
              </div>
              <p className="text-[11px] leading-relaxed text-[#8B8B96]">
                OpenRouter text &amp; vision models cannot generate raster images or videos. Free-Only lock stays ON.
              </p>
              {status?.mediaCapabilities ? (
                <div className="space-y-2 text-[11px]">
                  <div className="flex justify-between text-[#D1D1DA]">
                    <span>Image output models</span>
                    <span className="font-mono">{status.mediaCapabilities.imageModels.length} (paid)</span>
                  </div>
                  <div className="flex justify-between text-[#D1D1DA]">
                    <span>Video output models</span>
                    <span className="font-mono">{status.mediaCapabilities.videoModels.length} (paid)</span>
                  </div>
                  <div className="flex justify-between text-[#D1D1DA]">
                    <span>Audio output models</span>
                    <span className="font-mono">
                      {status.mediaCapabilities.audioModels.filter((m) => m.isFree).length} free /{' '}
                      {status.mediaCapabilities.audioModels.length}
                    </span>
                  </div>
                  {status.mediaCapabilities.missingRequestedIds.length > 0 && (
                    <div className="border-t border-white/[0.06] pt-2 text-[#6E6E78]">
                      <div className="font-medium text-amber-300/90">
                        {status.mediaCapabilities.missingRequestedIds.length} requested IDs not in OpenRouter catalog:
                      </div>
                      <ul className="mt-1 space-y-0.5 font-mono text-[10px]">
                        {status.mediaCapabilities.missingRequestedIds.map((m) => (
                          <li key={m.id} className="truncate">
                            · {m.id}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-[11px] text-[#6E6E78]">
                  Run Reconfigure AI System in Settings → Model Intelligence to probe live output modalities.
                </div>
              )}
            </div>
          </aside>

          {/* Right column: Active project & FFmpeg editor */}
          <div className="space-y-5">
            {!selectedProject ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.1] bg-[#0B0B0F] px-6 py-16 text-center">
                <FolderPlus className="h-7 w-7 text-[#5C5C66]" />
                <p className="mt-3 text-[14px] font-medium text-[#D4D4DC]">
                  Select or create a creative project
                </p>
                <p className="mt-1 max-w-[46ch] text-[12px] text-[#6E6E78]">
                  Store creative briefs, scripts, and visual prompts alongside real local video/audio clips edited and verified with FFmpeg.
                </p>
              </div>
            ) : (
              <>
                {/* Project Brief & Prompt */}
                <section className="rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-[16px] font-medium text-[#F2F2F5]">{selectedProject.name}</h2>
                      <p className="text-[11.5px] text-[#6E6E78]">
                        Version {selectedProject.version} · Creative Director: {status?.creativeBrainModel || 'auto'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={aspectDraft}
                        onChange={(e) => setAspectDraft(e.target.value as CreativeProject['aspectRatio'])}
                        aria-label="Target aspect ratio"
                        className="rounded-lg border border-white/[0.08] bg-[#050507] px-2.5 py-1.5 text-[12px] text-[#F2F2F5] outline-none"
                      >
                        <option value="16:9">16:9 Landscape</option>
                        <option value="9:16">9:16 Vertical / Reel</option>
                        <option value="1:1">1:1 Square</option>
                        <option value="original">Original</option>
                      </select>
                      <button
                        type="button"
                        disabled={busy === 'save'}
                        onClick={() => void handleSaveProject()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3.5 py-1.5 text-[12px] font-medium text-[#050507] hover:bg-white disabled:opacity-40"
                      >
                        {busy === 'save' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Save workspace
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <label className="block">
                      <span className="text-[11px] uppercase tracking-[0.05em] text-[#6E6E78]">Creative Brief</span>
                      <textarea
                        rows={3}
                        value={briefDraft}
                        onChange={(e) => setBriefDraft(e.target.value)}
                        placeholder="Objective, audience, mood, deliverables…"
                        className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#050507] px-3 py-2 text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-violet-500/60"
                      />
                    </label>
                    <label className="block">
                      <span className="text-[11px] uppercase tracking-[0.05em] text-[#6E6E78]">Visual Generation Prompt</span>
                      <textarea
                        rows={3}
                        value={promptDraft}
                        onChange={(e) => setPromptDraft(e.target.value)}
                        placeholder="Ready-to-use composition, lighting, lens, and color prompt…"
                        className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#050507] px-3 py-2 text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-violet-500/60"
                      />
                    </label>
                  </div>

                  <label className="block">
                    <span className="text-[11px] uppercase tracking-[0.05em] text-[#6E6E78]">Script / Shot List</span>
                    <textarea
                      rows={4}
                      value={scriptDraft}
                      onChange={(e) => setScriptDraft(e.target.value)}
                      placeholder="Scene-by-scene narration, timing cues, and edit instructions…"
                      className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#050507] px-3 py-2 font-mono text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-violet-500/60"
                    />
                  </label>
                </section>

                {/* Local FFmpeg Media Editing Pipeline */}
                <section className="rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Scissors className="h-4 w-4 text-violet-400" />
                      <h3 className="text-[14px] font-medium text-[#F2F2F5]">
                        Local FFmpeg Video &amp; Audio Editor
                      </h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:border-white/[0.25]">
                        <Upload className="h-3.5 w-3.5" />
                        Import media
                        <input
                          type="file"
                          accept="video/*,audio/*,image/*,.srt"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void handleUploadFile(f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        disabled={busy !== null || !status?.ffmpeg.available}
                        onClick={() => void handleGenerateSample()}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-[12px] font-medium text-white hover:bg-violet-500 disabled:opacity-40"
                      >
                        {busy === 'sample' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        Generate 3s test clip
                      </button>
                    </div>
                  </div>

                  {/* Preview */}
                  {selectedAsset && (
                    <div className="rounded-xl border border-white/[0.06] bg-[#050507] p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                        <span className="font-mono text-[#F2F2F5]">{selectedAsset.filename}</span>
                        <span className="text-[#8B8B96]">
                          {selectedAsset.durationSec != null ? `${selectedAsset.durationSec}s · ` : ''}
                          {selectedAsset.width && selectedAsset.height
                            ? `${selectedAsset.width}×${selectedAsset.height} · `
                            : ''}
                          {selectedAsset.codec ? `${selectedAsset.codec} · ` : ''}
                          {formatBytes(selectedAsset.sizeBytes)}
                        </span>
                      </div>
                      {selectedAsset.kind === 'video' && (
                        <video
                          key={selectedAsset.filename}
                          src={`/api/creative/projects/${selectedProject.id}/media/${selectedAsset.filename}`}
                          controls
                          className="max-h-[260px] w-full rounded-lg bg-black"
                        />
                      )}
                      {selectedAsset.kind === 'audio' && (
                        <audio
                          key={selectedAsset.filename}
                          src={`/api/creative/projects/${selectedProject.id}/media/${selectedAsset.filename}`}
                          controls
                          className="w-full"
                        />
                      )}
                      {selectedAsset.kind === 'image' && (
                        <img
                          src={`/api/creative/projects/${selectedProject.id}/media/${selectedAsset.filename}`}
                          alt={selectedAsset.filename}
                          className="max-h-[260px] rounded-lg object-contain"
                        />
                      )}
                    </div>
                  )}

                  {/* Edit Actions */}
                  {selectedAsset && (selectedAsset.kind === 'video' || selectedAsset.kind === 'audio') && (
                    <div className="grid grid-cols-1 gap-3 rounded-xl border border-white/[0.06] bg-[#08080B] p-4 md:grid-cols-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-[#8B8B96]">Trim (s):</span>
                        <input
                          type="number"
                          min={0}
                          step={0.5}
                          value={trimStart}
                          onChange={(e) => setTrimStart(Number(e.target.value) || 0)}
                          className="w-16 rounded border border-white/[0.1] bg-[#14141B] px-2 py-1 text-[12px] text-[#F2F2F5]"
                        />
                        <span className="text-[11px] text-[#6E6E78]">for</span>
                        <input
                          type="number"
                          min={0.5}
                          step={0.5}
                          value={trimDuration}
                          onChange={(e) => setTrimDuration(Number(e.target.value) || 1)}
                          className="w-16 rounded border border-white/[0.1] bg-[#14141B] px-2 py-1 text-[12px] text-[#F2F2F5]"
                        />
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() =>
                            void runEdit('trim', {
                              type: 'trim',
                              inputAssetId: selectedAsset.id,
                              startSec: trimStart,
                              durationSec: trimDuration,
                            })
                          }
                          className="rounded-lg border border-white/[0.1] bg-[#14141B] px-2.5 py-1 text-[11px] text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40"
                        >
                          {busy === 'trim' ? 'Trimming…' : 'Trim'}
                        </button>
                      </div>

                      {selectedAsset.kind === 'video' && (
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={reframeTarget}
                            onChange={(e) => setReframeTarget(e.target.value as '16:9' | '9:16' | '1:1')}
                            className="rounded border border-white/[0.1] bg-[#14141B] px-2 py-1 text-[12px] text-[#F2F2F5]"
                          >
                            <option value="9:16">9:16 Vertical</option>
                            <option value="16:9">16:9 Wide</option>
                            <option value="1:1">1:1 Square</option>
                          </select>
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() =>
                              void runEdit('reframe', {
                                type: 'reframe',
                                inputAssetId: selectedAsset.id,
                                aspectRatio: reframeTarget,
                              })
                            }
                            className="rounded-lg border border-white/[0.1] bg-[#14141B] px-2.5 py-1 text-[11px] text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40"
                          >
                            {busy === 'reframe' ? 'Reframing…' : 'Reframe'}
                          </button>
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2 md:col-span-2">
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() =>
                            void runEdit('normalize_audio', {
                              type: 'normalize_audio',
                              inputAssetId: selectedAsset.id,
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[11.5px] text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40"
                        >
                          <Volume2 className="h-3.5 w-3.5 text-violet-400" />
                          Normalize Audio (-16 LUFS)
                        </button>
                        {selectedAsset.kind === 'video' && (
                          <>
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() =>
                                void runEdit('compress', {
                                  type: 'compress',
                                  inputAssetId: selectedAsset.id,
                                  crf: 28,
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[11.5px] text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40"
                            >
                              <Film className="h-3.5 w-3.5 text-violet-400" />
                              Compress (CRF 28)
                            </button>
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() =>
                                void runEdit('extract_audio', {
                                  type: 'extract_audio',
                                  inputAssetId: selectedAsset.id,
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[11.5px] text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40"
                            >
                              <Music2 className="h-3.5 w-3.5 text-violet-400" />
                              Extract MP3
                            </button>
                            {videoAssets.length >= 2 && (
                              <button
                                type="button"
                                disabled={busy !== null}
                                onClick={() =>
                                  void runEdit('concat', {
                                    type: 'concat',
                                    inputAssetIds: videoAssets.slice(-2).map((a) => a.id),
                                  })
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[11.5px] text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40"
                              >
                                Concat Last 2 Clips
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Asset List */}
                  <div className="divide-y divide-white/[0.05] rounded-xl border border-white/[0.06]">
                    {selectedProject.assets.length === 0 ? (
                      <div className="px-4 py-6 text-center text-[12px] text-[#6E6E78]">
                        No media assets yet. Import a clip or click &ldquo;Generate 3s test clip&rdquo; to verify FFmpeg.
                      </div>
                    ) : (
                      selectedProject.assets.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          onClick={() => setSelectedAssetId(a.id)}
                          className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-[12px] transition ${
                            a.id === selectedAsset?.id ? 'bg-violet-600/15 text-[#EDE9FE]' : 'hover:bg-white/[0.02] text-[#D1D1DA]'
                          }`}
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-mono">{a.filename}</span>
                            <span className="ml-2 text-[11px] text-[#6E6E78]">{a.source.replace(/_/g, ' ')}</span>
                          </div>
                          <div className="shrink-0 font-mono text-[11px] text-[#8B8B96]">
                            {a.durationSec != null ? `${a.durationSec}s · ` : ''}
                            {formatBytes(a.sizeBytes)}
                          </div>
                        </button>
                      ))
                    )}
                  </div>

                  {/* Verified Edit History */}
                  {selectedProject.editHistory.length > 0 && (
                    <div className="space-y-2 border-t border-white/[0.06] pt-3">
                      <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[#6E6E78]">
                        Verified FFmpeg Edit Log
                      </div>
                      <ul className="space-y-1.5 text-[11.5px] text-[#A1A1AA]">
                        {selectedProject.editHistory.slice(0, 6).map((h) => (
                          <li key={h.id} className="flex justify-between gap-3">
                            <span>{h.summary}</span>
                            <span className="shrink-0 font-mono text-[#6E6E78]">{h.elapsedMs} ms</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
