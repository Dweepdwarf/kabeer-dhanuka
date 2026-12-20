/**
 * JARVIS Phase 3 — Offline Mode Manager, Hardware Advisor & Local Qwen Engine.
 *
 * - Detects host RAM, CPU cores, and optional GPU VRAM (via nvidia-smi).
 * - Recommends the best Qwen text + vision quantization size for this hardware.
 * - Probes local Ollama (127.0.0.1:11434) and llama.cpp (127.0.0.1:8080).
 * - Supports voice ("go offline" / "go online"), gesture hook, UI toggle, and
 *   auto-switch on network drop with spoken announcement.
 * - Computes the offline capability matrix across all 22 brains.
 * - Answers cleanly offline using Ollama/llama.cpp when available, or local
 *   SQLite memory/summaries inside preview environments.
 */

import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import { loadBrainRegistry, type Brain22Id } from '../multiBrain/brains22.ts';
import { evaluateDeterministicMath } from '../multiBrain/mathTool.ts';
import { searchMemoriesSemantic } from '../memory/localEmbeddings.ts';
import { matchFastPathCommand } from '../voice/fastPathCommands.ts';

const execFileAsync = promisify(execFile);

export interface HardwareProfile {
  platform: string;
  arch: string;
  cpuModel: string;
  cpuCores: number;
  totalRamGb: number;
  freeRamGb: number;
  gpuName: string | null;
  gpuVramGb: number | null;
  recommendedTextModel: string;
  recommendedVisionModel: string;
  recommendedQuant: string;
  visionSupportedOffline: boolean;
  rationale: string;
}

export interface LocalRuntimeStatus {
  ollamaReachable: boolean;
  ollamaBaseUrl: string;
  ollamaModels: string[];
  llamaCppReachable: boolean;
  llamaCppBaseUrl: string;
  checkedAtIso: string;
}

export interface OfflineState {
  manualOffline: boolean;
  autoOffline: boolean;
  effectiveOffline: boolean;
  networkOnline: boolean;
  reason: string;
  announcement: string | null;
  updatedAtIso: string;
  source: 'manual_ui' | 'voice' | 'gesture' | 'auto_network' | 'init';
}

export interface BrainOfflineCapability {
  id: Brain22Id;
  index: number;
  name: string;
  offlineStatus: 'available_local' | 'available_limited' | 'unavailable_offline';
  engine: string;
  note: string;
}

let state: OfflineState = {
  manualOffline: false,
  autoOffline: false,
  effectiveOffline: false,
  networkOnline: true,
  reason: 'Online — free-first multi-brain routing active',
  announcement: null,
  updatedAtIso: new Date().toISOString(),
  source: 'init',
};

let cachedHardware: { atMs: number; profile: HardwareProfile } | null = null;
let cachedRuntimes: { atMs: number; status: LocalRuntimeStatus } | null = null;

async function probeNvidiaGpu(): Promise<{ name: string | null; vramGb: number | null }> {
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 600 },
    );
    const firstLine = stdout.trim().split('\n')[0];
    if (!firstLine) return { name: null, vramGb: null };
    const [name, memMbStr] = firstLine.split(',').map((s) => s.trim());
    const memMb = Number(memMbStr);
    return {
      name: name || null,
      vramGb: Number.isFinite(memMb) && memMb > 0 ? Number((memMb / 1024).toFixed(1)) : null,
    };
  } catch {
    return { name: null, vramGb: null };
  }
}

export async function detectHardwareProfile(force = false): Promise<HardwareProfile> {
  if (!force && cachedHardware && Date.now() - cachedHardware.atMs < 60_000) {
    return cachedHardware.profile;
  }
  const cpus = os.cpus();
  const totalRamGb = Number((os.totalmem() / 1024 ** 3).toFixed(1));
  const freeRamGb = Number((os.freemem() / 1024 ** 3).toFixed(1));
  const gpu = await probeNvidiaGpu();

  const usableGb = gpu.vramGb ? Math.max(gpu.vramGb, totalRamGb * 0.6) : totalRamGb;
  let recommendedTextModel = 'qwen2.5:1.5b';
  let recommendedVisionModel = 'none (RAM too tight for VL)';
  let recommendedQuant = 'Q4_K_M';
  let visionSupportedOffline = false;
  let rationale = 'Minimal RAM footprint — prioritize ultra-small quantized Qwen.';

  if (usableGb >= 24) {
    recommendedTextModel = 'qwen2.5:14b-instruct';
    recommendedVisionModel = 'qwen2.5-vl:7b';
    recommendedQuant = 'Q4_K_M (or Q5_K_M)';
    visionSupportedOffline = true;
    rationale = '24+ GB available — runs 14B text and 7B vision Qwen comfortably offline.';
  } else if (usableGb >= 14) {
    recommendedTextModel = 'qwen2.5:7b-instruct';
    recommendedVisionModel = 'qwen2.5-vl:3b';
    recommendedQuant = 'Q4_K_M';
    visionSupportedOffline = true;
    rationale = '14–23 GB available — strong 7B text + compact 3B vision Qwen offline.';
  } else if (usableGb >= 7) {
    recommendedTextModel = 'qwen2.5:3b-instruct';
    recommendedVisionModel = 'qwen2.5-vl:3b (slow on CPU)';
    recommendedQuant = 'Q4_K_M';
    visionSupportedOffline = true;
    rationale = '7–13 GB available — snappy 3B Qwen text; vision works best with GPU.';
  } else if (usableGb >= 4) {
    recommendedTextModel = 'qwen2.5:1.5b-instruct';
    recommendedVisionModel = 'unavailable (upgrade to ≥ 8 GB RAM)';
    recommendedQuant = 'Q4_0';
    visionSupportedOffline = false;
    rationale = '4–6 GB available — stick to 1.5B Qwen text + local memory + fast-path commands.';
  }

  const profile: HardwareProfile = {
    platform: os.platform(),
    arch: os.arch(),
    cpuModel: cpus[0]?.model?.trim() || 'Unknown CPU',
    cpuCores: cpus.length || 1,
    totalRamGb,
    freeRamGb,
    gpuName: gpu.name,
    gpuVramGb: gpu.vramGb,
    recommendedTextModel,
    recommendedVisionModel,
    recommendedQuant,
    visionSupportedOffline,
    rationale,
  };
  cachedHardware = { atMs: Date.now(), profile };
  return profile;
}

export async function probeLocalRuntimes(force = false): Promise<LocalRuntimeStatus> {
  if (!force && cachedRuntimes && Date.now() - cachedRuntimes.atMs < 15_000) {
    return cachedRuntimes.status;
  }
  const ollamaBaseUrl = (process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434').replace(/\/+$/, '');
  const llamaCppBaseUrl = (process.env.LLAMACPP_BASE_URL ?? 'http://127.0.0.1:8080').replace(/\/+$/, '');

  let ollamaReachable = false;
  let ollamaModels: string[] = [];
  let llamaCppReachable = false;

  if (process.env.JARVIS_DISABLE_OLLAMA_PROBE !== '1') {
    try {
      const res = await fetch(`${ollamaBaseUrl}/api/tags`, { signal: AbortSignal.timeout(350) });
      if (res.ok) {
        const data = (await res.json()) as { models?: Array<{ name?: string }> };
        ollamaReachable = true;
        ollamaModels = (data.models ?? []).map((m) => String(m.name ?? '')).filter(Boolean);
      }
    } catch {
      ollamaReachable = false;
    }

    try {
      const res = await fetch(`${llamaCppBaseUrl}/health`, { signal: AbortSignal.timeout(250) });
      if (res.ok && (res.headers.get('content-type') ?? '').includes('application/json')) {
        const body = (await res.json()) as { status?: string; slots_idle?: number; slots_processing?: number };
        llamaCppReachable = body?.status === 'ok' && (typeof body.slots_idle === 'number' || typeof body.slots_processing === 'number');
      }
    } catch {
      llamaCppReachable = false;
    }
  }

  const status: LocalRuntimeStatus = {
    ollamaReachable,
    ollamaBaseUrl,
    ollamaModels,
    llamaCppReachable,
    llamaCppBaseUrl,
    checkedAtIso: new Date().toISOString(),
  };
  cachedRuntimes = { atMs: Date.now(), status };
  return status;
}

export function getOfflineState(): OfflineState {
  return { ...state };
}

export function setOfflineMode(input: {
  manualOffline?: boolean;
  networkOnline?: boolean;
  source?: OfflineState['source'];
}): OfflineState {
  const prevEffective = state.effectiveOffline;
  if (typeof input.manualOffline === 'boolean') state.manualOffline = input.manualOffline;
  if (typeof input.networkOnline === 'boolean') {
    state.networkOnline = input.networkOnline;
    state.autoOffline = !input.networkOnline;
  }

  const nextEffective = state.manualOffline || state.autoOffline;
  state.effectiveOffline = nextEffective;
  state.source = input.source ?? 'manual_ui';
  state.updatedAtIso = new Date().toISOString();

  if (nextEffective) {
    state.reason = state.manualOffline
      ? 'Offline mode enabled — running locally with same persona & memory'
      : 'Network dropped — auto-switched to offline local mode';
    state.announcement = prevEffective !== nextEffective ? 'Network unavailable. Switching to offline mode. Your local memory and persona remain active.' : null;
  } else {
    state.reason = 'Online — free-first multi-brain routing active';
    state.announcement = prevEffective !== nextEffective ? 'Back online. Syncing local memories and restoring full routing.' : null;
  }

  return getOfflineState();
}

export async function getOfflineBrainMatrix(): Promise<{
  hardware: HardwareProfile;
  runtimes: LocalRuntimeStatus;
  brains: BrainOfflineCapability[];
}> {
  const [hardware, runtimes] = await Promise.all([detectHardwareProfile(), probeLocalRuntimes()]);
  const reg = loadBrainRegistry();
  const hasLocalLlm = runtimes.ollamaReachable || runtimes.llamaCppReachable;
  const hasQwenModel = runtimes.ollamaModels.some((m) => /qwen/i.test(m));
  const localEngineLabel = runtimes.ollamaReachable
    ? hasQwenModel
      ? `Ollama (${runtimes.ollamaModels.find((m) => /qwen/i.test(m))})`
      : 'Ollama (pull recommended Qwen)'
    : runtimes.llamaCppReachable
      ? 'llama.cpp server'
      : `Preview fallback (desktop: ${hardware.recommendedTextModel})`;

  const brains: BrainOfflineCapability[] = reg.brains
    .filter((b) => !b.isExtra)
    .map((b) => {
      switch (b.id) {
        case 'router':
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: 'available_local',
            engine: 'Local rule router + keyword fast path',
            note: 'Instant < 2 ms routing with zero network needed.',
          };
        case 'fast_chat':
        case 'summarizer':
        case 'translator':
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: hasLocalLlm ? 'available_local' : 'available_limited',
            engine: localEngineLabel,
            note: hasLocalLlm
              ? 'Full local Qwen inference ready.'
              : 'Uses local SQLite memory & templates here; full Qwen runs via Ollama/llama.cpp on desktop.',
          };
        case 'coder':
        case 'debugger':
        case 'writer':
        case 'tutor':
        case 'planner':
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: hasLocalLlm ? 'available_local' : 'available_limited',
            engine: localEngineLabel,
            note: hasLocalLlm
              ? 'Local Qwen coding/reasoning ready.'
              : `Desktop offline ready with ${hardware.recommendedTextModel}.`,
          };
        case 'math_data':
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: 'available_local',
            engine: 'Deterministic JS math parser + local Qwen',
            note: 'Exact arithmetic works 100% offline with zero model latency.',
          };
        case 'memory_keeper':
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: 'available_local',
            engine: 'SQLite + local 384-d embeddings + local extractor',
            note: 'Always local-only. < 50 ms semantic retrieval.',
          };
        case 'safety_guard':
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: 'available_local',
            engine: 'Local PII/secret guard + prompt-injection rules',
            note: 'Blocks passwords, cards, and IDs 100% offline.',
          };
        case 'stt':
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: 'available_limited',
            engine: 'faster-whisper / whisper.cpp (desktop sidecar)',
            note: 'Browser Web Speech / desktop audio engine handles STT.',
          };
        case 'tts':
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: 'available_local',
            engine: 'Web Audio metallic DSP + Kokoro/Piper (desktop)',
            note: 'Metallic robotic DSP runs locally in real time.',
          };
        case 'vision':
        case 'ocr_docs':
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: hardware.visionSupportedOffline
              ? hasLocalLlm
                ? 'available_local'
                : 'available_limited'
              : 'unavailable_offline',
            engine: hardware.visionSupportedOffline
              ? hardware.recommendedVisionModel
              : 'Unavailable on this RAM budget',
            note: hardware.visionSupportedOffline
              ? 'Requires local Qwen-VL pulled in Ollama.'
              : 'Needs ≥ 7 GB RAM or GPU VRAM for local vision.',
          };
        case 'image_gen':
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: hardware.gpuVramGb && hardware.gpuVramGb >= 6 ? 'available_limited' : 'unavailable_offline',
            engine: hardware.gpuVramGb && hardware.gpuVramGb >= 6 ? 'Local FLUX / SDXL' : 'No compatible GPU detected',
            note: 'Requires dedicated GPU (≥ 6 GB VRAM) for local diffusion.',
          };
        case 'researcher':
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: 'unavailable_offline',
            engine: 'Requires live web search',
            note: 'Cannot fetch new web sources while offline; falls back to local memory.',
          };
        case 'deep_reasoner':
        case 'psychologist':
        case 'sociologist':
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: hasLocalLlm && hardware.totalRamGb >= 12 ? 'available_local' : 'available_limited',
            engine: localEngineLabel,
            note: 'Runs best with 14B Qwen on ≥ 16 GB RAM; lighter quality on smaller quantizations.',
          };
        case 'pc_operator':
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: 'available_local',
            engine: 'Local fast-path command registry',
            note: 'Executes fast commands offline; native OS actions land in Phase 4.',
          };
        default:
          return {
            id: b.id,
            index: b.index,
            name: b.name,
            offlineStatus: 'available_limited',
            engine: localEngineLabel,
            note: 'Auxiliary brain routed via local fallback.',
          };
      }
    });

  return { hardware, runtimes, brains };
}

export async function chatOfflineLocal(input: {
  userId: string;
  query: string;
  brainId?: string;
}): Promise<{ reply: string; engine: string; memoryHits: number; latencyMs: number }> {
  const t0 = performance.now();

  // 1. Check deterministic fast-path command first (< 2 ms)
  const fast = matchFastPathCommand(input.query);
  if (fast.matched && fast.replyText) {
    return {
      reply: fast.replyText,
      engine: 'offline_fast_path',
      memoryHits: 0,
      latencyMs: Number((performance.now() - t0).toFixed(3)),
    };
  }

  // 2. Check deterministic math evaluator
  const math = evaluateDeterministicMath(input.query);
  if (math) {
    return {
      reply: `${math.expression} = ${math.formatted}`,
      engine: 'offline_math_tool',
      memoryHits: 0,
      latencyMs: Number((performance.now() - t0).toFixed(3)),
    };
  }

  // 3. Retrieve relevant local memories (< 50 ms)
  const memSearch = await searchMemoriesSemantic({
    userId: input.userId,
    query: input.query,
    topK: 4,
    minScore: 0.12,
    allowOllama: false,
  });

  // 4. Try local Ollama Qwen if running
  const runtimes = await probeLocalRuntimes();
  if (runtimes.ollamaReachable) {
    const qwen = runtimes.ollamaModels.find((m) => /qwen/i.test(m)) ?? runtimes.ollamaModels[0];
    if (qwen) {
      try {
        const memBlock =
          memSearch.hits.length > 0
            ? `Known local memories:\n${memSearch.hits.map((h) => `- ${h.memory.content}`).join('\n')}\n\n`
            : '';
        const res = await fetch(`${runtimes.ollamaBaseUrl}/api/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: qwen,
            prompt: `You are JARVIS operating offline. Stay concise and factual.\n${memBlock}User: ${input.query}\nJARVIS:`,
            stream: false,
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (res.ok) {
          const data = (await res.json()) as { response?: string };
          if (data.response?.trim()) {
            return {
              reply: data.response.trim(),
              engine: `ollama:${qwen}`,
              memoryHits: memSearch.hits.length,
              latencyMs: Number((performance.now() - t0).toFixed(3)),
            };
          }
        }
      } catch {
        // Fall through cleanly to local SQLite memory response
      }
    }
  }

  // 5. Try local llama.cpp server if running
  if (runtimes.llamaCppReachable) {
    try {
      const memBlock =
        memSearch.hits.length > 0
          ? `Known memories:\n${memSearch.hits.map((h) => `- ${h.memory.content}`).join('\n')}\n`
          : '';
      const res = await fetch(`${runtimes.llamaCppBaseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [
            { role: 'system', content: `You are JARVIS operating offline. Stay concise.\n${memBlock}` },
            { role: 'user', content: input.query },
          ],
          temperature: 0.4,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) {
          return {
            reply: text,
            engine: 'llama.cpp',
            memoryHits: memSearch.hits.length,
            latencyMs: Number((performance.now() - t0).toFixed(3)),
          };
        }
      }
    } catch {
      // Fall through cleanly
    }
  }

  // 6. Preview/no-local-LLM fallback: answer faithfully from local SQLite memory
  if (memSearch.hits.length > 0) {
    const top = memSearch.hits[0].memory.content;
    const extras = memSearch.hits
      .slice(1, 3)
      .map((h) => h.memory.content)
      .join(' · ');
    return {
      reply: extras
        ? `Offline mode (local memory): ${top} (Also noted: ${extras})`
        : `Offline mode (local memory): ${top}`,
      engine: 'offline_local_memory',
      memoryHits: memSearch.hits.length,
      latencyMs: Number((performance.now() - t0).toFixed(3)),
    };
  }

  return {
    reply:
      'I am in offline mode and found no matching local memory yet. Connect Ollama (with recommended Qwen) on desktop for full offline reasoning, or go online for free hosted brains.',
    engine: 'offline_standby',
    memoryHits: 0,
    latencyMs: Number((performance.now() - t0).toFixed(3)),
  };
}
