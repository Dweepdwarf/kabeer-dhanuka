import {
  ALLOWED_MEMORY_CATEGORIES,
  containsSensitiveSecret,
  isSensitivePersonalDetail,
  normalizeCategory,
  type ExtractedMemoryCandidate,
} from './memoryHelpers.ts';
import { neuralRequestManager } from './multiBrain/neuralRequestManager.ts';
import type { MemoryItem } from '../types/jarvis.ts';

export interface StructuredExtractionResult {
  personal: Array<{
    title: string;
    content: string;
    categorySlug: string;
    memoryKind: 'fact' | 'goal' | 'workflow' | 'instruction' | 'detail';
    importance: number;
    confidence: number;
    isSensitive: boolean;
    inferenceReason: string;
  }>;
  preferences: Array<{
    category: 'communication' | 'learning' | 'emotional' | 'workflow' | 'general';
    label: string;
    value: string;
    rationale: string;
    importance: number;
  }>;
  knowledge: Array<{
    title: string;
    content: string;
    knowledgeType: 'note' | 'research' | 'explanation' | 'reference' | 'concept' | 'summary';
    summary: string;
    importance: number;
  }>;
  projectUpdates: Array<{
    name: string;
    purpose?: string;
    requirements?: string;
    goals?: string;
    decisions?: string;
    problems?: string;
    previousAttempts?: string;
    currentProgress?: string;
    nextSteps?: string;
    newTasks: string[];
  }>;
  emotionalContext: {
    shouldStore: boolean;
    contextSummary: string;
    supportStyle?: string;
    patternKey?: string;
    patternObservation?: string;
    preferredResponseStyle?: string;
  } | null;
}

const EMPTY_EXTRACTION: StructuredExtractionResult = {
  personal: [],
  preferences: [],
  knowledge: [],
  projectUpdates: [],
  emotionalContext: null,
};

const STRUCTURED_EXTRACTION_INSTRUCTION = [
  'You are a careful, privacy-first Memory Intelligence Extractor for JARVIS.',
  'Classify ONLY genuinely durable, useful information explicitly shared by the user into these buckets:',
  '- personal: lasting personal facts, goals, workflows, or repeated instructions. Mark sensitive items (health, address, phone, email, birthday, family, finances) with isSensitive=true so the user confirms before saving.',
  '- preferences: communication, learning, response-style, or workflow preferences (e.g., concise answers, step-by-step explanations, empathetic listening during hard moments).',
  '- knowledge: notes, research findings, concepts, explanations, or reference material the user wants kept.',
  '- projectUpdates: independent project progress, requirements, goals, decisions, problems, previous attempts, next steps, and concrete newTasks.',
  '- emotionalContext (ONLY if emotional memory is enabled): brief, tentative, non-diagnostic conversational tone context (e.g., "appeared frustrated debugging a build and asked for practical steps"). NEVER produce psychological diagnoses, personality labels, or permanent emotional traits.',
  'DO NOT store greetings, one-off chatter, hypotheticals, or secrets (API keys, passwords, tokens, PINs, card numbers, SSNs).',
  'If nothing durable was shared, return empty arrays and emotionalContext: null.',
  'Respond strictly with JSON matching: {"personal":[{"title":"","content":"","categorySlug":"personal","memoryKind":"fact|goal|workflow|instruction|detail","importance":0.8,"confidence":0.9,"isSensitive":false,"inferenceReason":""}],"preferences":[{"category":"communication|learning|emotional|workflow|general","label":"","value":"","rationale":"","importance":0.85}],"knowledge":[{"title":"","content":"","knowledgeType":"note|research|explanation|reference|concept|summary","summary":"","importance":0.75}],"projectUpdates":[{"name":"","purpose":"","requirements":"","goals":"","decisions":"","problems":"","previousAttempts":"","currentProgress":"","nextSteps":"","newTasks":[]}],"emotionalContext":null}.',
].join(' ');

const LEGACY_EXTRACTION_INSTRUCTION = [
  'You are a careful long-term memory extractor for a personal AI assistant.',
  'Extract ONLY durable, useful facts explicitly shared by the user: ongoing projects, stable preferences, instructions, personal context, or lasting tasks/reference facts.',
  'NEVER extract passwords, API keys, access tokens, PINs, card numbers, SSNs, or other secrets.',
  'Mark sensitive personal details with isSensitive=true.',
  'If nothing worth saving long-term was shared, return {"memories": []}.',
  `Respond with JSON matching {"memories": [{"action": "create"|"update", "targetTitle"?: string, "category": ${ALLOWED_MEMORY_CATEGORIES.map((c) => `"${c}"`).join('|')}, "title": string, "content": string, "projectGoal"?: string, "projectDecisions"?: string, "projectProgress"?: string, "projectNextSteps"?: string, "isSensitive": boolean, "confidence": number}]}.`,
].join(' ');

function stripFences(raw: string): string {
  return raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
}

function parseStructuredIntelligence(
  rawText: string | undefined,
  emotionalMemoryEnabled: boolean,
): StructuredExtractionResult {
  const raw = stripFences(rawText ?? '');
  if (!raw) return EMPTY_EXTRACTION;
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return EMPTY_EXTRACTION;
  }

  const out: StructuredExtractionResult = {
    personal: [],
    preferences: [],
    knowledge: [],
    projectUpdates: [],
    emotionalContext: null,
  };

  if (Array.isArray(parsed.personal)) {
    for (const item of parsed.personal.slice(0, 3)) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Record<string, unknown>;
      const title = typeof e.title === 'string' ? e.title.trim().slice(0, 120) : '';
      const content = typeof e.content === 'string' ? e.content.trim().slice(0, 1200) : '';
      if (!title || !content) continue;
      const conf = typeof e.confidence === 'number' ? e.confidence : 0.8;
      if (conf < 0.65) continue;
      if (containsSensitiveSecret(`${title}\n${content}`).hasSecret) continue;
      const kindRaw = typeof e.memoryKind === 'string' ? e.memoryKind : 'fact';
      const memoryKind = (['fact', 'goal', 'workflow', 'instruction', 'detail'].includes(kindRaw)
        ? kindRaw
        : 'fact') as StructuredExtractionResult['personal'][number]['memoryKind'];
      const isSensitive =
        e.isSensitive === true || isSensitivePersonalDetail('personal', title, content);
      out.personal.push({
        title,
        content,
        categorySlug: typeof e.categorySlug === 'string' && e.categorySlug.trim() ? e.categorySlug.trim() : 'personal',
        memoryKind,
        importance: typeof e.importance === 'number' ? Math.min(1, Math.max(0.2, e.importance)) : 0.75,
        confidence: Math.min(1, Math.max(0, conf)),
        isSensitive,
        inferenceReason:
          typeof e.inferenceReason === 'string' && e.inferenceReason.trim()
            ? e.inferenceReason.trim().slice(0, 200)
            : 'Explicitly mentioned as lasting personal context.',
      });
    }
  }

  if (Array.isArray(parsed.preferences)) {
    for (const item of parsed.preferences.slice(0, 3)) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Record<string, unknown>;
      const label = typeof e.label === 'string' ? e.label.trim().slice(0, 100) : '';
      const value = typeof e.value === 'string' ? e.value.trim().slice(0, 600) : '';
      if (!label || !value) continue;
      if (containsSensitiveSecret(`${label}\n${value}`).hasSecret) continue;
      const catRaw = typeof e.category === 'string' ? e.category : 'communication';
      const category = (['communication', 'learning', 'emotional', 'workflow', 'general'].includes(catRaw)
        ? catRaw
        : 'communication') as StructuredExtractionResult['preferences'][number]['category'];
      out.preferences.push({
        category,
        label,
        value,
        rationale: typeof e.rationale === 'string' ? e.rationale.trim().slice(0, 200) : '',
        importance: typeof e.importance === 'number' ? Math.min(1, Math.max(0.3, e.importance)) : 0.85,
      });
    }
  }

  if (Array.isArray(parsed.knowledge)) {
    for (const item of parsed.knowledge.slice(0, 2)) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Record<string, unknown>;
      const title = typeof e.title === 'string' ? e.title.trim().slice(0, 120) : '';
      const content = typeof e.content === 'string' ? e.content.trim().slice(0, 2400) : '';
      if (!title || !content) continue;
      if (containsSensitiveSecret(`${title}\n${content}`).hasSecret) continue;
      const ktRaw = typeof e.knowledgeType === 'string' ? e.knowledgeType : 'note';
      const knowledgeType = (['note', 'research', 'explanation', 'reference', 'concept', 'summary'].includes(ktRaw)
        ? ktRaw
        : 'note') as StructuredExtractionResult['knowledge'][number]['knowledgeType'];
      out.knowledge.push({
        title,
        content,
        knowledgeType,
        summary: typeof e.summary === 'string' ? e.summary.trim().slice(0, 300) : content.slice(0, 180),
        importance: typeof e.importance === 'number' ? Math.min(1, Math.max(0.2, e.importance)) : 0.72,
      });
    }
  }

  if (Array.isArray(parsed.projectUpdates)) {
    for (const item of parsed.projectUpdates.slice(0, 2)) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Record<string, unknown>;
      const name = typeof e.name === 'string' ? e.name.trim().slice(0, 100) : '';
      if (!name) continue;
      const serialized = JSON.stringify(e);
      if (containsSensitiveSecret(serialized).hasSecret) continue;
      const cleanStr = (v: unknown) =>
        typeof v === 'string' && v.trim() ? v.trim().slice(0, 800) : undefined;
      out.projectUpdates.push({
        name,
        purpose: cleanStr(e.purpose),
        requirements: cleanStr(e.requirements),
        goals: cleanStr(e.goals),
        decisions: cleanStr(e.decisions),
        problems: cleanStr(e.problems),
        previousAttempts: cleanStr(e.previousAttempts),
        currentProgress: cleanStr(e.currentProgress),
        nextSteps: cleanStr(e.nextSteps),
        newTasks: Array.isArray(e.newTasks)
          ? e.newTasks
              .filter((t): t is string => typeof t === 'string' && t.trim().length > 2)
              .map((t) => t.trim().slice(0, 160))
              .slice(0, 6)
          : [],
      });
    }
  }

  if (emotionalMemoryEnabled && parsed.emotionalContext && typeof parsed.emotionalContext === 'object') {
    const ec = parsed.emotionalContext as Record<string, unknown>;
    const summary = typeof ec.contextSummary === 'string' ? ec.contextSummary.trim().slice(0, 280) : '';
    if (ec.shouldStore === true && summary && !containsSensitiveSecret(summary).hasSecret) {
      out.emotionalContext = {
        shouldStore: true,
        contextSummary: summary,
        supportStyle: typeof ec.supportStyle === 'string' ? ec.supportStyle.trim().slice(0, 120) : undefined,
        patternKey: typeof ec.patternKey === 'string' ? ec.patternKey.trim().slice(0, 60) : undefined,
        patternObservation:
          typeof ec.patternObservation === 'string' ? ec.patternObservation.trim().slice(0, 240) : undefined,
        preferredResponseStyle:
          typeof ec.preferredResponseStyle === 'string'
            ? ec.preferredResponseStyle.trim().slice(0, 180)
            : undefined,
      };
    }
  }

  return out;
}

export async function extractStructuredIntelligenceWithOpenRouter(params: {
  apiKey: string | null;
  userPrompt: string;
  assistantReply: string;
  existingProjects: string[];
  existingTitles: string[];
  emotionalMemoryEnabled: boolean;
  model?: string;
  fallbackModel?: string | null;
  appName?: string;
  siteUrl?: string;
}): Promise<StructuredExtractionResult> {
  if (!params.apiKey) return EMPTY_EXTRACTION;
  if (containsSensitiveSecret(params.userPrompt).hasSecret) return EMPTY_EXTRACTION;
  if (params.userPrompt.trim().length < 10) return EMPTY_EXTRACTION;

  const input = [
    `Emotional memory enabled: ${params.emotionalMemoryEnabled ? 'YES' : 'NO (return emotionalContext: null)'}`,
    `Known project names: ${params.existingProjects.length > 0 ? params.existingProjects.slice(0, 12).join(', ') : '(none)'}`,
    `Existing memory titles: ${params.existingTitles.length > 0 ? params.existingTitles.slice(0, 20).join('; ') : '(none)'}`,
    '',
    'User message:',
    params.userPrompt.slice(0, 1600),
    '',
    'Assistant reply (context only — store ONLY facts/preferences/projects stated by the user):',
    params.assistantReply.slice(0, 600),
  ].join('\n');

  try {
    const result = await neuralRequestManager.execute({
      mode: 'chat',
      scopeKey: 'memory-extractor',
      brainId: 'memory',
      apiKey: params.apiKey,
      freeOnly: true,
      allowPaidFallback: false,
      candidateModels: [params.model, params.fallbackModel].filter((id): id is string => Boolean(id)),
      systemInstruction: STRUCTURED_EXTRACTION_INSTRUCTION,
      prompt: input,
      jsonMode: true,
      temperature: 0.1,
      timeoutMs: 14_000,
      appName: params.appName,
      siteUrl: params.siteUrl,
      cacheable: true,
      purpose: 'memory_extraction',
      priority: 'background',
    });
    if (!result.ok) return EMPTY_EXTRACTION;
    return parseStructuredIntelligence(result.text, params.emotionalMemoryEnabled);
  } catch {
    return EMPTY_EXTRACTION;
  }
}

export async function extractMemoryCandidatesWithOpenRouter(
  apiKey: string | null,
  userPrompt: string,
  assistantReply: string,
  existingMemories: Array<Pick<MemoryItem, 'id' | 'category' | 'title' | 'content'>>,
  model?: string,
  fallbackModel?: string | null,
): Promise<ExtractedMemoryCandidate[]> {
  if (!apiKey) return [];
  if (containsSensitiveSecret(userPrompt).hasSecret) return [];
  if (userPrompt.trim().length < 8) return [];

  const existingSummary =
    existingMemories.length > 0
      ? existingMemories
          .slice(0, 20)
          .map((m) => `- [${m.category}] ${m.title}: ${m.content.slice(0, 120)}`)
          .join('\n')
      : '(none yet)';

  const extractionInput = [
    'Existing memories:',
    existingSummary,
    '',
    'Latest user message:',
    userPrompt,
    '',
    'Assistant reply:',
    assistantReply.slice(0, 600),
  ].join('\n');

  try {
    const result = await neuralRequestManager.execute({
      mode: 'chat',
      scopeKey: 'memory-extractor',
      brainId: 'memory',
      apiKey,
      freeOnly: true,
      allowPaidFallback: false,
      candidateModels: [model, fallbackModel].filter((id): id is string => Boolean(id)),
      systemInstruction: LEGACY_EXTRACTION_INSTRUCTION,
      prompt: extractionInput,
      jsonMode: true,
      temperature: 0.1,
      timeoutMs: 15_000,
      cacheable: true,
      purpose: 'legacy_memory_extraction',
      priority: 'background',
    });
    if (!result.ok) return [];
    const raw = stripFences(result.text ?? '');
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { memories?: unknown[] };
    if (!Array.isArray(parsed.memories)) return [];

    const out: ExtractedMemoryCandidate[] = [];
    for (const item of parsed.memories.slice(0, 3)) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      const title = typeof entry.title === 'string' ? entry.title.trim().slice(0, 120) : '';
      const content = typeof entry.content === 'string' ? entry.content.trim().slice(0, 1200) : '';
      if (!title || !content) continue;
      const confidence =
        typeof entry.confidence === 'number' && Number.isFinite(entry.confidence)
          ? entry.confidence
          : 0.8;
      if (confidence < 0.65) continue;
      if (containsSensitiveSecret(`${title}\n${content}`).hasSecret) continue;
      const category = normalizeCategory(entry.category);
      const isSensitive =
        entry.isSensitive === true || isSensitivePersonalDetail(category, title, content);
      out.push({
        action: entry.action === 'update' ? 'update' : 'create',
        targetTitle:
          typeof entry.targetTitle === 'string' && entry.targetTitle.trim()
            ? entry.targetTitle.trim()
            : undefined,
        category,
        title,
        content,
        projectGoal: typeof entry.projectGoal === 'string' ? entry.projectGoal.trim().slice(0, 600) : null,
        projectDecisions:
          typeof entry.projectDecisions === 'string' ? entry.projectDecisions.trim().slice(0, 600) : null,
        projectProgress:
          typeof entry.projectProgress === 'string' ? entry.projectProgress.trim().slice(0, 600) : null,
        projectNextSteps:
          typeof entry.projectNextSteps === 'string' ? entry.projectNextSteps.trim().slice(0, 600) : null,
        isSensitive,
        confidence,
      });
    }
    return out;
  } catch {
    return [];
  }
}
