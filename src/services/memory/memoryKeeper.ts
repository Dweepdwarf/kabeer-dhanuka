/**
 * JARVIS Phase 3 — Memory Keeper (LOCAL-only brain).
 *
 * - Decides what is worth remembering after each turn (facts, preferences,
 *   contacts, episodes, tasks).
 * - Deduplicates and merges updates via local embedding cosine similarity.
 * - Strictly refuses passwords, card numbers, API keys, and ID numbers.
 * - Enforces Private mode (saves nothing when enabled).
 * - Supports "Jarvis, forget that" (tombstones last-mentioned memory).
 * - Compresses older conversation turns into a compact rolling summary.
 */

import {
  appendP3AuditLog,
  createP3Memory,
  getLastMentionedP3Memory,
  getP3PrivateMode,
  listP3Memories,
  listP3Messages,
  tombstoneP3Memory,
  updateP3ConversationSummary,
  updateP3Memory,
  type MemoryLayer,
  type MemoryType,
  type P3Memory,
  type PrivacyLevel,
} from '../../db/phase3Store.ts';
import {
  computeDeterministicEmbedding,
  cosineSimilarity,
  indexMemoryEmbedding,
} from './localEmbeddings.ts';
import { scanForForbiddenSecrets } from './piiGuard.ts';

export interface MemoryExtractionCandidate {
  memoryType: MemoryType;
  layer: MemoryLayer;
  content: string;
  tags: string[];
  importance: number;
  privacyLevel: PrivacyLevel;
}

export interface MemoryKeeperOutcome {
  saved: P3Memory[];
  merged: P3Memory[];
  skippedPrivateMode: boolean;
  blockedSecrets: string[];
  engine: 'ollama_local_qwen' | 'local_deterministic_extractor';
  latencyMs: number;
}

function classifyPrivacy(text: string): PrivacyLevel {
  if (/\b(medical|doctor|health|diagnosis|salary|income|bank|address|phone|email|dm|private|secret|confidential)\b/i.test(text)) {
    return 'private';
  }
  return 'personal';
}

function extractTags(text: string, type: MemoryType): string[] {
  const tags = new Set<string>([type]);
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !/^(that|this|with|from|have|like|prefer|remember|always|never|about|would|could|should|will|your|user|wants|needs)$/.test(w));
  for (const w of words.slice(0, 5)) tags.add(w);
  return Array.from(tags);
}

/**
 * Deterministic local extractor (runs in < 1 ms when local Ollama Qwen isn't running).
 */
export function extractMemoryCandidatesDeterministic(userMessage: string): MemoryExtractionCandidate[] {
  const raw = userMessage.trim();
  if (!raw || raw.length < 6) return [];

  // Never store pure questions or fast commands
  if (/^(what|who|when|where|why|how|can you|could you|tell me|show me|open|turn|zoom|stop|go offline|go online|forget that)\b/i.test(raw) && !/\bremember\b/i.test(raw)) {
    return [];
  }

  const out: MemoryExtractionCandidate[] = [];

  const push = (memoryType: MemoryType, layer: MemoryLayer, content: string, importance: number) => {
    const cleaned = content.trim().replace(/[.!?]+$/, '');
    if (cleaned.length < 5) return;
    out.push({
      memoryType,
      layer,
      content: cleaned.charAt(0).toUpperCase() + cleaned.slice(1),
      tags: extractTags(cleaned, memoryType),
      importance,
      privacyLevel: classifyPrivacy(cleaned),
    });
  };

  // Explicit "remember that ..."
  const rememberMatch = /\bremember(?:\s+that)?\s+(.+)/i.exec(raw);
  if (rememberMatch?.[1]) {
    const body = rememberMatch[1].trim();
    if (/\b(prefer|like|love|hate|always|never|favorite|favourite)\b/i.test(body)) {
      push('preference', 'long_term', body, 0.9);
    } else if (/\b(task|todo|deadline|finish|build|ship|buy|submit)\b/i.test(body)) {
      push('task', 'task', body, 0.85);
    } else if (/\b(call|meet|friend|brother|sister|mom|dad|manager|colleague|contact|boss)\b/i.test(body)) {
      push('contact', 'long_term', body, 0.85);
    } else {
      push('fact', 'long_term', body, 0.92);
    }
    return out;
  }

  // Identity / personal facts
  if (/\b(my name is|call me|i am called|i live in|i'?m from|i work (at|for|as)|my birthday is|my favorite|my favourite|i own|i study|i speak|my dog|my cat|my car|my phone|my laptop|my timezone|i use)\b/i.test(raw)) {
    const isPref = /\b(favorite|favourite|prefer|use)\b/i.test(raw);
    push(isPref ? 'preference' : 'fact', 'long_term', raw, 0.85);
    return out;
  }

  // Preferences
  if (/\b(i prefer|i like|i love|i hate|i dislike|i always|i never|don'?t call me|keep answers)\b/i.test(raw)) {
    push('preference', 'long_term', raw, 0.78);
    return out;
  }

  // Tasks / projects
  if (/\b(i need to|remind me to|todo:|my task is|i'?m working on|my project is|deadline is)\b/i.test(raw)) {
    push('task', 'task', raw, 0.8);
    return out;
  }

  // Contacts
  if (/\b(my (friend|brother|sister|mother|father|mom|dad|wife|husband|partner|boss|manager|coworker|colleague|mentor|doctor)\s+\w+)\b/i.test(raw)) {
    push('contact', 'long_term', raw, 0.78);
    return out;
  }

  // Episodes (past events with time anchor)
  if (/\b(yesterday|last (week|month|night|year)|earlier today|this morning|today i)\b/i.test(raw) && raw.split(/\s+/).length >= 5) {
    push('episode', 'episodic', raw, 0.65);
    return out;
  }

  return out;
}

async function tryOllamaMemoryExtraction(userMessage: string): Promise<MemoryExtractionCandidate[] | null> {
  if (process.env.JARVIS_DISABLE_OLLAMA_PROBE === '1') return null;
  const baseUrl = (process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434').replace(/\/+$/, '');
  try {
    const tagsRes = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(250) });
    if (!tagsRes.ok) return null;
    const tagsData = (await tagsRes.json()) as { models?: Array<{ name?: string }> };
    const model = (tagsData.models ?? []).map((m) => String(m.name ?? '')).find((n) => /qwen/i.test(n));
    if (!model) return null;

    const prompt = [
      'You are the local Memory Keeper brain for Jarvis.',
      'Extract durable memories from the user message as a JSON array only.',
      'Each item: {"memoryType":"fact|preference|contact|episode|task","content":"concise fact","importance":0.1-1.0}.',
      'Never extract passwords, card numbers, API keys, CVVs, or ID numbers. Return [] if nothing durable.',
      `User message: ${JSON.stringify(userMessage.slice(0, 600))}`,
    ].join('\n');

    const res = await fetch(`${baseUrl}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, stream: false, format: 'json', options: { temperature: 0.1, num_predict: 180 } }),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { response?: string };
    const parsed = JSON.parse(data.response ?? '[]');
    const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.memories) ? parsed.memories : [];
    const validTypes = new Set<MemoryType>(['fact', 'preference', 'contact', 'episode', 'task']);
    return items
      .filter((x: Record<string, unknown>) => typeof x?.content === 'string' && validTypes.has(x.memoryType as MemoryType))
      .map((x: Record<string, unknown>) => {
        const type = x.memoryType as MemoryType;
        const content = String(x.content).trim();
        return {
          memoryType: type,
          layer: type === 'episode' ? 'episodic' : type === 'task' ? 'task' : 'long_term',
          content,
          tags: extractTags(content, type),
          importance: Math.max(0.2, Math.min(1, Number(x.importance ?? 0.7))),
          privacyLevel: classifyPrivacy(content),
        } satisfies MemoryExtractionCandidate;
      });
  } catch {
    return null;
  }
}

function findDuplicateMemory(existing: P3Memory[], candidate: MemoryExtractionCandidate): P3Memory | null {
  const candVec = computeDeterministicEmbedding(`${candidate.memoryType} ${candidate.content} ${candidate.tags.join(' ')}`);
  const candNorm = candidate.content.toLowerCase().trim();

  for (const mem of existing) {
    if (mem.memoryType !== candidate.memoryType) continue;
    const memNorm = mem.content.toLowerCase().trim();
    if (memNorm === candNorm || memNorm.includes(candNorm) || candNorm.includes(memNorm)) {
      return mem;
    }
    const memVec = computeDeterministicEmbedding(`${mem.memoryType} ${mem.content} ${mem.tags.join(' ')}`);
    const sim = cosineSimilarity(candVec, memVec);
    if (sim >= 0.86) return mem;
  }
  return null;
}

export async function runMemoryKeeperAfterTurn(input: {
  userId: string;
  userMessage: string;
  conversationId?: string | null;
  deviceId?: string;
  useOllamaIfAvailable?: boolean;
}): Promise<MemoryKeeperOutcome> {
  const t0 = performance.now();

  if (getP3PrivateMode(input.userId)) {
    return {
      saved: [],
      merged: [],
      skippedPrivateMode: true,
      blockedSecrets: [],
      engine: 'local_deterministic_extractor',
      latencyMs: Number((performance.now() - t0).toFixed(3)),
    };
  }

  // Strictly block forbidden PII/secrets before anything touches extraction or storage
  const scan = scanForForbiddenSecrets(input.userMessage);
  if (scan.blocked) {
    appendP3AuditLog({
      userId: input.userId,
      deviceId: input.deviceId ?? 'local-primary',
      eventType: 'memory_pii_blocked',
      privacyLevel: 'private',
      destination: 'local_sqlite',
      blocked: true,
      detail: `Blocked sensitive data from memory: ${scan.reasons.join(', ')}`,
    });
    return {
      saved: [],
      merged: [],
      skippedPrivateMode: false,
      blockedSecrets: scan.reasons,
      engine: 'local_deterministic_extractor',
      latencyMs: Number((performance.now() - t0).toFixed(3)),
    };
  }

  let engine: MemoryKeeperOutcome['engine'] = 'local_deterministic_extractor';
  let candidates: MemoryExtractionCandidate[] | null = null;
  if (input.useOllamaIfAvailable) {
    candidates = await tryOllamaMemoryExtraction(input.userMessage);
    if (candidates) engine = 'ollama_local_qwen';
  }
  if (!candidates) {
    candidates = extractMemoryCandidatesDeterministic(input.userMessage);
  }

  const existing = listP3Memories({ userId: input.userId, limit: 400 });
  const saved: P3Memory[] = [];
  const merged: P3Memory[] = [];

  for (const cand of candidates) {
    const candScan = scanForForbiddenSecrets(cand.content);
    if (candScan.blocked) continue;

    const dup = findDuplicateMemory(existing, cand);
    if (dup) {
      const mergedContent = cand.content.length >= dup.content.length ? cand.content : dup.content;
      const mergedTags = Array.from(new Set([...dup.tags, ...cand.tags])).slice(0, 12);
      const updated = updateP3Memory(
        input.userId,
        dup.id,
        {
          content: mergedContent,
          tags: mergedTags,
          importance: Math.max(dup.importance, cand.importance),
          privacyLevel: dup.privacyLevel === 'private' || cand.privacyLevel === 'private' ? 'private' : dup.privacyLevel,
        },
        input.deviceId ?? 'local-primary',
      );
      if (updated) {
        await indexMemoryEmbedding(updated, false);
        merged.push(updated);
      }
    } else {
      const created = createP3Memory({
        userId: input.userId,
        memoryType: cand.memoryType,
        layer: cand.layer,
        content: cand.content,
        tags: cand.tags,
        importance: cand.importance,
        sourceConversationId: input.conversationId ?? null,
        privacyLevel: cand.privacyLevel,
        deviceId: input.deviceId ?? 'local-primary',
      });
      await indexMemoryEmbedding(created, false);
      saved.push(created);
      existing.unshift(created);
    }
  }

  return {
    saved,
    merged,
    skippedPrivateMode: false,
    blockedSecrets: [],
    engine,
    latencyMs: Number((performance.now() - t0).toFixed(3)),
  };
}

export function forgetLastMentionedMemory(
  userId: string,
  deviceId = 'local-primary',
): { deleted: P3Memory | null; message: string } {
  const last = getLastMentionedP3Memory(userId);
  if (!last) {
    return { deleted: null, message: 'Nothing recent to forget.' };
  }
  const tombstoned = tombstoneP3Memory(userId, last.id, deviceId);
  appendP3AuditLog({
    userId,
    deviceId,
    eventType: 'memory_forget_last',
    privacyLevel: last.privacyLevel,
    destination: 'local_sqlite',
    blocked: false,
    detail: `Tombstoned memory ${last.id}`,
  });
  return {
    deleted: tombstoned,
    message: `Forgotten: "${last.content.slice(0, 80)}${last.content.length > 80 ? '...' : ''}"`,
  };
}

/**
 * Compresses older conversation turns into a compact rolling summary so
 * prompts stay small and fast.
 */
export function compressRollingConversationSummary(
  userId: string,
  conversationId: string,
  options?: { keepRecentTurns?: number; maxSummaryChars?: number; deviceId?: string },
): string {
  const keepRecent = options?.keepRecentTurns ?? 6;
  const maxChars = options?.maxSummaryChars ?? 700;
  const msgs = listP3Messages(userId, conversationId, 120);
  if (msgs.length <= keepRecent) return '';

  const older = msgs.slice(0, msgs.length - keepRecent);
  const bullets: string[] = [];
  for (const m of older) {
    const clean = m.content.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    const prefix = m.role === 'user' ? 'User' : 'Jarvis';
    bullets.push(`${prefix}: ${clean.slice(0, 110)}${clean.length > 110 ? '...' : ''}`);
  }

  let summary = '';
  // Keep newest salient bullets first within budget
  for (let i = bullets.length - 1; i >= 0; i -= 1) {
    const line = bullets[i];
    if (summary.length + line.length + 2 > maxChars) break;
    summary = summary ? `${line}\n${summary}` : line;
  }

  updateP3ConversationSummary(userId, conversationId, summary, older.length, options?.deviceId ?? 'local-primary');
  return summary;
}
