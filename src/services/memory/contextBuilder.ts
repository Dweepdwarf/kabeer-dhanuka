/**
 * JARVIS Phase 3 — Single Context Builder with Hard Token Budget per Brain.
 *
 * Assembles the minimal prompt:
 *   1. Persona
 *   2. Relevant memories (top-k local semantic search, < 50 ms)
 *   3. Rolling conversation summary
 *   4. Recent turns
 * Enforces a hard token budget per brain so prompts stay fast and predictable.
 */

import {
  ensureP3Conversation,
  estimateTokens,
  listP3Messages,
  touchP3MemoryMention,
  type P3Memory,
  type P3Message,
  type PrivacyLevel,
} from '../../db/phase3Store.ts';
import { searchMemoriesSemantic } from './localEmbeddings.ts';

export const BRAIN_TOKEN_BUDGETS: Record<string, number> = {
  router: 320,
  fast_chat: 900,
  deep_reasoner: 2200,
  coder: 2400,
  vision: 1400,
  summarizer: 1800,
  translator: 1000,
  memory_keeper: 800,
  writer: 1600,
  planner: 1500,
  research: 2200,
  default: 1200,
};

export interface BuiltContext {
  brainId: string;
  tokenBudget: number;
  estimatedTokens: number;
  systemPrompt: string;
  memoriesUsed: Array<{ id: string; memoryType: string; content: string; score: number; privacyLevel: PrivacyLevel }>;
  summary: string;
  recentTurns: Array<{ role: P3Message['role']; content: string }>;
  retrievalMs: number;
  highestPrivacyLevel: PrivacyLevel;
  privateMemoriesWithheld?: number;
  embeddingModel: string;
}

const DEFAULT_PERSONA =
  'You are JARVIS: crisp, direct, calm, slightly metallic precision. Answer accurately, stay concise unless depth is requested, and never invent facts.';

export async function buildContextPrompt(input: {
  brainId?: string;
  persona?: string;
  query: string;
  userId: string;
  conversationId?: string;
  tokenBudget?: number;
  topKMemories?: number;
  maxRecentTurns?: number;
  touchMentions?: boolean;
  excludePrivateForHosted?: boolean;
}): Promise<BuiltContext> {
  const brainId = input.brainId ?? 'fast_chat';
  const tokenBudget = Math.max(
    180,
    input.tokenBudget ?? BRAIN_TOKEN_BUDGETS[brainId] ?? BRAIN_TOKEN_BUDGETS.default,
  );
  const persona = (input.persona ?? DEFAULT_PERSONA).trim();
  const excludePrivate = input.excludePrivateForHosted === true;

  // Reserve budget sections cleanly
  let remaining = tokenBudget;
  const personaTokens = Math.min(remaining, estimateTokens(persona));
  remaining -= personaTokens;

  // 1. Semantic memory retrieval (< 50 ms local)
  const memSearch = await searchMemoriesSemantic({
    userId: input.userId,
    query: input.query,
    topK: input.topKMemories ?? 5,
    minScore: 0.08,
    allowOllama: false,
  });

  const memoryBudget = Math.min(Math.floor(tokenBudget * 0.3), remaining);
  let memTokensUsed = 0;
  const memoriesUsed: BuiltContext['memoriesUsed'] = [];
  let highestPrivacyLevel: PrivacyLevel = 'public';
  let privateMemoriesWithheld = 0;

  const rankPrivacy = (p: PrivacyLevel) => (p === 'private' ? 2 : p === 'personal' ? 1 : 0);

  for (const hit of memSearch.hits) {
    if (excludePrivate && hit.memory.privacyLevel === 'private') {
      privateMemoriesWithheld += 1;
      continue;
    }
    const line = `[${hit.memory.memoryType}] ${hit.memory.content}`;
    const tok = estimateTokens(line);
    if (memTokensUsed + tok > memoryBudget) continue;
    memTokensUsed += tok;
    memoriesUsed.push({
      id: hit.memory.id,
      memoryType: hit.memory.memoryType,
      content: hit.memory.content,
      score: hit.score,
      privacyLevel: hit.memory.privacyLevel,
    });
    if (rankPrivacy(hit.memory.privacyLevel) > rankPrivacy(highestPrivacyLevel)) {
      highestPrivacyLevel = hit.memory.privacyLevel;
    }
    if (input.touchMentions !== false) {
      touchP3MemoryMention(input.userId, hit.memory.id);
    }
  }
  remaining -= memTokensUsed;

  // 2. Rolling summary + recent turns
  let summary = '';
  const recentTurns: BuiltContext['recentTurns'] = [];
  if (input.conversationId) {
    const conv = ensureP3Conversation(input.userId, input.conversationId);
    const summaryBudget = Math.min(Math.floor(tokenBudget * 0.22), remaining);
    if (conv.rollingSummary && summaryBudget > 20) {
      const clipped = conv.rollingSummary.slice(0, summaryBudget * 4);
      summary = clipped;
      remaining -= estimateTokens(summary);
    }

    const msgs = listP3Messages(input.userId, input.conversationId, input.maxRecentTurns ?? 8);
    // Keep most recent turns first until budget runs out
    const keptReversed: BuiltContext['recentTurns'] = [];
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      const m = msgs[i];
      if (excludePrivate && m.privacyLevel === 'private') {
        continue;
      }
      const tok = estimateTokens(m.content) + 4;
      if (tok > remaining) continue;
      remaining -= tok;
      keptReversed.push({ role: m.role, content: m.content });
      if (rankPrivacy(m.privacyLevel) > rankPrivacy(highestPrivacyLevel)) {
        highestPrivacyLevel = m.privacyLevel;
      }
    }
    recentTurns.push(...keptReversed.reverse());
  }

  const sections: string[] = [persona];
  if (memoriesUsed.length > 0) {
    sections.push(
      'Relevant memories:\n' + memoriesUsed.map((m) => `- (${m.memoryType}) ${m.content}`).join('\n'),
    );
  }
  if (summary) {
    sections.push(`Earlier conversation summary:\n${summary}`);
  }

  const systemPrompt = sections.join('\n\n');
  const estimatedTokens =
    estimateTokens(systemPrompt) +
    recentTurns.reduce((sum, t) => sum + estimateTokens(t.content) + 4, 0);

  return {
    brainId,
    tokenBudget,
    estimatedTokens: Math.min(tokenBudget, estimatedTokens),
    systemPrompt,
    memoriesUsed,
    summary,
    recentTurns,
    retrievalMs: memSearch.latencyMs,
    highestPrivacyLevel,
    privateMemoriesWithheld,
    embeddingModel: memSearch.modelName,
  };
}

export function formatMemoriesLine(memories: P3Memory[]): string {
  return memories.map((m) => `(${m.memoryType}) ${m.content}`).join('; ');
}
