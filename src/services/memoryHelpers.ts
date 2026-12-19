import type { MemoryCategory, MemoryItem } from '../types/jarvis.ts';

export const ALLOWED_MEMORY_CATEGORIES: readonly MemoryCategory[] = [
  'personal',
  'preferences',
  'conversations',
  'projects',
  'tasks',
  'reference',
] as const;

const CATEGORY_SET = new Set<string>(ALLOWED_MEMORY_CATEGORIES);

export const MAX_MEMORY_TITLE_LENGTH = 120;
export const MAX_MEMORY_CONTENT_LENGTH = 1200;
export const MAX_PROJECT_FIELD_LENGTH = 600;
export const MAX_INJECTED_MEMORIES = 6;
export const MAX_INJECTED_MEMORY_CHARS = 2000;

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when',
  'at', 'by', 'for', 'with', 'about', 'against', 'between', 'into', 'through',
  'during', 'before', 'after', 'above', 'below', 'to', 'from', 'up', 'down',
  'in', 'out', 'on', 'off', 'over', 'under', 'again', 'further', 'once',
  'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'do', 'does', 'did', 'will', 'would', 'shall', 'should', 'can', 'could', 'may',
  'might', 'must', 'of', 'this', 'that', 'these', 'those', 'my', 'your', 'our',
  'his', 'her', 'its', 'their', 'me', 'you', 'us', 'him', 'them', 'i', 'we',
  'what', 'which', 'who', 'whom', 'how', 'why', 'where', 'just', 'like', 'tell',
  'know', 'remember', 'please', 'jarvis', 'hello', 'hey', 'hi', 'thanks',
]);

export interface SecretCheckResult {
  hasSecret: boolean;
  reason?: string;
}

const SECRET_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\bAIza[0-9A-Za-z\-_]{20,}\b/, reason: 'Looks like a Google API key.' },
  { pattern: /\bsk-[0-9A-Za-z\-_]{16,}\b/, reason: 'Looks like a secret API key.' },
  { pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[0-9A-Za-z]{20,}\b/, reason: 'Looks like a GitHub token.' },
  { pattern: /\bxox[baprs]-[0-9A-Za-z\-]{10,}\b/, reason: 'Looks like a Slack token.' },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/, reason: 'Looks like an AWS access key.' },
  { pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/, reason: 'Contains a private key block.' },
  {
    pattern: /\b(?:password|passwd|passcode|api[_\s-]?key|secret[_\s-]?key|access[_\s-]?token|auth[_\s-]?token|pin\s*code|cvv|security\s*code)\b\s*(?:is|=|:)\s*['"]?[^\s'",;]{4,}/i,
    reason: 'Contains a password, token, PIN, or secret key.',
  },
  { pattern: /\b\d{3}-\d{2}-\d{4}\b/, reason: 'Looks like a Social Security number.' },
  { pattern: /\b(?:\d[ -]*?){13,16}\b/, reason: 'Looks like a payment card number.' },
];

export function containsSensitiveSecret(text: string): SecretCheckResult {
  const sample = text.trim();
  if (!sample) return { hasSecret: false };
  for (const entry of SECRET_PATTERNS) {
    if (entry.pattern.test(sample)) {
      return { hasSecret: true, reason: entry.reason };
    }
  }
  return { hasSecret: false };
}

const SENSITIVE_PERSONAL_PATTERNS: RegExp[] = [
  /\b(?:diagnos|medical|medication|prescription|allergy|allergic|health condition|blood type|doctor|therapist|mental health|asthma|diabetes|depress|anxiety)\b/i,
  /\b(?:street address|home address|live at|my address|apartment|postal code|zip code)\b/i,
  /\b(?:phone number|mobile number|call me at|\+?\d[\d\s().-]{7,}\d)\b/i,
  /\b(?:bank account|routing number|salary|income|debt|mortgage|credit score|tax id|passport|driver'?s license)\b/i,
  /\b(?:date of birth|birthday is|born on|my age is)\b/i,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
];

export function isSensitivePersonalDetail(
  category: MemoryCategory,
  title: string,
  content: string,
): boolean {
  const combined = `${title}\n${content}`;
  if (SENSITIVE_PERSONAL_PATTERNS.some((pattern) => pattern.test(combined))) {
    return true;
  }
  if (category === 'personal' && /\b(?:family|spouse|partner|wife|husband|child|daughter|son|address|location|city)\b/i.test(combined)) {
    return true;
  }
  return false;
}

export function normalizeCategory(value: unknown, fallback: MemoryCategory = 'preferences'): MemoryCategory {
  if (typeof value === 'string') {
    const clean = value.trim().toLowerCase();
    if (CATEGORY_SET.has(clean)) {
      return clean as MemoryCategory;
    }
  }
  return fallback;
}

export function extractSearchTerms(text: string): string[] {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return Array.from(new Set(tokens)).slice(0, 64);
}

export function buildKeywordsString(fields: Array<string | null | undefined>): string {
  return extractSearchTerms(fields.filter(Boolean).join(' ')).join(' ');
}

export interface MemoryWriteInput {
  category: MemoryCategory;
  title: string;
  content: string;
  sourceLabel: string;
  isSensitive: boolean;
  projectGoal?: string | null;
  projectDecisions?: string | null;
  projectProgress?: string | null;
  projectNextSteps?: string | null;
  confidence?: number;
}

export type MemoryValidationResult =
  | { ok: true; value: MemoryWriteInput; requiresSensitiveConfirmation: boolean }
  | { ok: false; code: 'INVALID_REQUEST' | 'SECRET_BLOCKED'; error: string };

function cleanOptionalText(val: unknown, maxLen: number): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

export function validateMemoryInput(
  body: unknown,
  options?: { defaultSourceLabel?: string; skipSensitiveGate?: boolean },
): MemoryValidationResult {
  if (!body || typeof body !== 'object') {
    return { ok: false, code: 'INVALID_REQUEST', error: 'Invalid memory payload.' };
  }

  const record = body as Record<string, unknown>;
  const category = normalizeCategory(record.category);
  if (record.category !== undefined && !CATEGORY_SET.has(String(record.category).toLowerCase())) {
    return { ok: false, code: 'INVALID_REQUEST', error: 'Invalid memory category.' };
  }

  const title = typeof record.title === 'string' ? record.title.trim() : '';
  const content = typeof record.content === 'string' ? record.content.trim() : '';

  if (!title) {
    return { ok: false, code: 'INVALID_REQUEST', error: 'Memory title is required.' };
  }
  if (!content) {
    return { ok: false, code: 'INVALID_REQUEST', error: 'Memory content is required.' };
  }
  if (title.length > MAX_MEMORY_TITLE_LENGTH) {
    return {
      ok: false,
      code: 'INVALID_REQUEST',
      error: `Title must be under ${MAX_MEMORY_TITLE_LENGTH} characters.`,
    };
  }
  if (content.length > MAX_MEMORY_CONTENT_LENGTH) {
    return {
      ok: false,
      code: 'INVALID_REQUEST',
      error: `Memory note must be under ${MAX_MEMORY_CONTENT_LENGTH} characters.`,
    };
  }

  const projectGoal = cleanOptionalText(record.projectGoal, MAX_PROJECT_FIELD_LENGTH);
  const projectDecisions = cleanOptionalText(record.projectDecisions, MAX_PROJECT_FIELD_LENGTH);
  const projectProgress = cleanOptionalText(record.projectProgress, MAX_PROJECT_FIELD_LENGTH);
  const projectNextSteps = cleanOptionalText(record.projectNextSteps, MAX_PROJECT_FIELD_LENGTH);

  const combinedText = [title, content, projectGoal, projectDecisions, projectProgress, projectNextSteps]
    .filter(Boolean)
    .join('\n');

  const secretCheck = containsSensitiveSecret(combinedText);
  if (secretCheck.hasSecret) {
    return {
      ok: false,
      code: 'SECRET_BLOCKED',
      error: `For your security, JARVIS won't store secrets in memory. ${secretCheck.reason ?? ''}`.trim(),
    };
  }

  const flaggedSensitive =
    record.isSensitive === true || isSensitivePersonalDetail(category, title, content);

  const sourceLabel =
    typeof record.sourceLabel === 'string' && record.sourceLabel.trim()
      ? record.sourceLabel.trim().slice(0, 60)
      : (options?.defaultSourceLabel ?? 'Saved note');

  const confidence =
    typeof record.confidence === 'number' && Number.isFinite(record.confidence)
      ? Math.min(1, Math.max(0, record.confidence))
      : 1.0;

  return {
    ok: true,
    requiresSensitiveConfirmation: flaggedSensitive && !options?.skipSensitiveGate && record.confirmSensitive !== true,
    value: {
      category,
      title,
      content,
      sourceLabel,
      isSensitive: flaggedSensitive,
      projectGoal,
      projectDecisions,
      projectProgress,
      projectNextSteps,
      confidence,
    },
  };
}

export interface SearchableMemory extends Pick<
  MemoryItem,
  | 'id'
  | 'category'
  | 'title'
  | 'content'
  | 'sourceLabel'
  | 'updatedAt'
  | 'projectGoal'
  | 'projectDecisions'
  | 'projectProgress'
  | 'projectNextSteps'
> {
  updatedAtMs?: number;
  keywords?: string;
}

export function scoreMemoryRelevance(
  memory: SearchableMemory,
  query: string,
  nowMs = Date.now(),
): number {
  const queryTerms = extractSearchTerms(query);
  const titleLower = memory.title.toLowerCase();
  const contentLower = [
    memory.content,
    memory.projectGoal,
    memory.projectDecisions,
    memory.projectProgress,
    memory.projectNextSteps,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const keywordSet = new Set(
    (memory.keywords ?? buildKeywordsString([memory.title, contentLower])).split(' ').filter(Boolean),
  );

  let score = 0;

  if (queryTerms.length > 0) {
    for (const term of queryTerms) {
      if (titleLower.includes(term)) score += 5;
      else if (keywordSet.has(term)) score += 3;
      else if (contentLower.includes(term)) score += 1.5;
    }
  }

  const queryLower = query.toLowerCase();
  const askingAboutProject = /\b(project|roadmap|progress|next step|decision|goal|build|app|working on)\b/.test(
    queryLower,
  );
  const askingAboutIdentity = /\b(who am i|about me|my name|my preference|remember|what do you know|my style)\b/.test(
    queryLower,
  );

  if (askingAboutProject && memory.category === 'projects') score += 4;
  if (askingAboutIdentity && (memory.category === 'personal' || memory.category === 'preferences')) {
    score += 3;
  }

  // Subtle boost for concise user instructions/preferences even on general turns
  if (memory.category === 'preferences' && score > 0) score += 0.5;

  // Mild recency tie-breaker (max +1.0 for memories updated within the last week)
  if (typeof memory.updatedAtMs === 'number' && memory.updatedAtMs > 0) {
    const ageDays = Math.max(0, (nowMs - memory.updatedAtMs) / (1000 * 60 * 60 * 24));
    score += Math.max(0, 1 - ageDays / 14);
  }

  return score;
}

export function selectRelevantMemories<T extends SearchableMemory>(
  allMemories: T[],
  query: string,
  limit = MAX_INJECTED_MEMORIES,
  maxChars = MAX_INJECTED_MEMORY_CHARS,
): T[] {
  if (allMemories.length === 0) return [];

  const queryTerms = extractSearchTerms(query);
  const isBroadRecall = /\b(what do you remember|what do you know about me|my memories|who am i|my projects|summary of my)\b/i.test(
    query,
  );

  const scored = allMemories
    .map((memory) => ({ memory, score: scoreMemoryRelevance(memory, query) }))
    .sort((a, b) => b.score - a.score);

  const selected: T[] = [];
  let charBudget = 0;

  for (const entry of scored) {
    if (selected.length >= limit) break;
    // Do not inject unrelated memories just to fill context
    const minScore = isBroadRecall ? 0.1 : queryTerms.length > 0 ? 1.5 : 100;
    if (entry.score < minScore) continue;

    const estLength =
      entry.memory.title.length +
      entry.memory.content.length +
      (entry.memory.projectGoal?.length ?? 0) +
      (entry.memory.projectDecisions?.length ?? 0) +
      (entry.memory.projectProgress?.length ?? 0) +
      (entry.memory.projectNextSteps?.length ?? 0) +
      64;

    if (selected.length > 0 && charBudget + estLength > maxChars) continue;

    selected.push(entry.memory);
    charBudget += estLength;
  }

  return selected;
}

export function formatMemoriesForPrompt(memories: SearchableMemory[]): string {
  if (memories.length === 0) return '';

  const lines = memories.map((m) => {
    const parts = [`- [${m.category}] ${m.title}: ${m.content}`];
    if (m.category === 'projects') {
      if (m.projectGoal) parts.push(`  Goal: ${m.projectGoal}`);
      if (m.projectDecisions) parts.push(`  Decisions: ${m.projectDecisions}`);
      if (m.projectProgress) parts.push(`  Progress: ${m.projectProgress}`);
      if (m.projectNextSteps) parts.push(`  Next steps: ${m.projectNextSteps}`);
    }
    return parts.join('\n');
  });

  return [
    'RELEVANT LONG-TERM MEMORIES FOR THIS USER (use naturally when helpful; do not fabricate details outside these notes; if the user corrects an outdated fact, acknowledge the update):',
    ...lines,
  ].join('\n');
}

export interface ExtractedMemoryCandidate {
  action?: 'create' | 'update';
  targetTitle?: string;
  category: MemoryCategory;
  title: string;
  content: string;
  projectGoal?: string | null;
  projectDecisions?: string | null;
  projectProgress?: string | null;
  projectNextSteps?: string | null;
  isSensitive?: boolean;
  confidence?: number;
}

export function findMatchingMemory<T extends Pick<MemoryItem, 'id' | 'category' | 'title' | 'content'>>(
  candidate: ExtractedMemoryCandidate,
  existing: T[],
): T | null {
  const targetTitle = (candidate.targetTitle || candidate.title).trim().toLowerCase();
  if (!targetTitle) return null;

  const exact = existing.find(
    (m) => m.title.trim().toLowerCase() === targetTitle,
  );
  if (exact) return exact;

  // Match same-category project or preference when title overlaps strongly
  const candidateTerms = new Set(extractSearchTerms(targetTitle));
  if (candidateTerms.size === 0) return null;

  let best: { item: T; overlap: number } | null = null;
  for (const item of existing) {
    if (item.category !== candidate.category) continue;
    const itemTerms = extractSearchTerms(item.title);
    if (itemTerms.length === 0) continue;
    const matches = itemTerms.filter((t) => candidateTerms.has(t)).length;
    const ratio = matches / Math.max(candidateTerms.size, itemTerms.length);
    if ((ratio >= 0.65 || (matches >= 2 && matches / Math.min(candidateTerms.size, itemTerms.length) >= 0.9)) && (!best || ratio > best.overlap)) {
      best = { item, overlap: ratio };
    }
  }
  return best?.item ?? null;
}

export function formatRelativeDate(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return 'Saved';
  const diffMs = Date.now() - date.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

// ─────────────────────────────────────────────────────────────────────────────
// Project Continuity & Multi-System Context Helpers
// ─────────────────────────────────────────────────────────────────────────────

const PROJECT_CONTINUE_PATTERNS: RegExp[] = [
  /\b(continue|resume|pick up|carry on|get back to|where (?:were we|did we leave off))\b.*\b(project|app|build|work|roadmap|feature|task)\b/i,
  /\b(continue|resume)\s+(?:my|the|our)\b/i,
  /\bwhat(?:'s| is) next (?:for|on|in) (?:my|the|our)\b/i,
  /\bproject status\b/i,
  /\bupdate on (?:my|the|our) project\b/i,
];

export function detectProjectContinuationIntent(prompt: string): boolean {
  const clean = prompt.trim();
  if (!clean) return false;
  return PROJECT_CONTINUE_PATTERNS.some((re) => re.test(clean));
}

export interface ProjectSummaryLike {
  id: string;
  name: string;
  purpose: string;
  requirements: string;
  goals: string;
  decisions: string;
  problems: string;
  previousAttempts: string;
  currentProgress: string;
  nextSteps: string;
  versionNumber: number;
  status: string;
  tasks: Array<{ title: string; status: string; priority: string; notes: string }>;
  memories: Array<{ title: string; content: string; memoryType: string }>;
  lastAccessedAtIso: string;
}

export function scoreProjectMatch(project: ProjectSummaryLike, query: string): number {
  const qLower = query.toLowerCase();
  const nameLower = project.name.toLowerCase();
  let score = 0;

  if (nameLower && qLower.includes(nameLower)) score += 15;

  const queryTerms = extractSearchTerms(query);
  const projectTerms = new Set(
    extractSearchTerms([project.name, project.purpose, project.goals, project.requirements].join(' ')),
  );
  for (const term of queryTerms) {
    if (nameLower.includes(term)) score += 5;
    else if (projectTerms.has(term)) score += 2;
  }

  if (project.status === 'active' && score > 0) score += 2;
  if (detectProjectContinuationIntent(query) && project.status === 'active') {
    score += 3;
    const ageHours = Math.max(
      0,
      (Date.now() - new Date(project.lastAccessedAtIso).getTime()) / (1000 * 60 * 60),
    );
    score += Math.max(0, 2 - ageHours / 48);
  }
  return score;
}

export function selectMatchingProject<T extends ProjectSummaryLike>(
  projectsList: T[],
  query: string,
): T | null {
  if (projectsList.length === 0) return null;
  const continuation = detectProjectContinuationIntent(query);
  const scored = projectsList
    .map((project) => ({ project, score: scoreProjectMatch(project, query) }))
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  if (!best) return null;
  if (continuation && best.score >= 2) return best.project;
  if (best.score >= 5) return best.project;
  return null;
}

export function formatProjectContinuityContext(project: ProjectSummaryLike): string {
  const completed = project.tasks.filter((t) => t.status === 'completed');
  const pending = project.tasks.filter((t) => t.status !== 'completed');

  const lines = [
    `ACTIVE PROJECT CONTINUITY — "${project.name}" (v${project.versionNumber}, status: ${project.status}):`,
  ];
  if (project.purpose) lines.push(`- Purpose: ${project.purpose}`);
  if (project.requirements) lines.push(`- Requirements: ${project.requirements}`);
  if (project.goals) lines.push(`- Goals: ${project.goals}`);
  if (project.decisions) lines.push(`- Key decisions: ${project.decisions}`);
  if (project.currentProgress) lines.push(`- Current progress: ${project.currentProgress}`);
  if (project.problems) lines.push(`- Known problems: ${project.problems}`);
  if (project.previousAttempts) lines.push(`- Previous attempts: ${project.previousAttempts}`);
  if (completed.length > 0) {
    lines.push(`- Completed tasks (${completed.length}): ${completed.slice(0, 6).map((t) => t.title).join('; ')}`);
  }
  if (pending.length > 0) {
    lines.push(`- Pending tasks (${pending.length}): ${pending.slice(0, 8).map((t) => `${t.title} [${t.priority}]`).join('; ')}`);
  }
  if (project.nextSteps) lines.push(`- Next steps: ${project.nextSteps}`);
  if (project.memories.length > 0) {
    lines.push('- Recent project notes:');
    for (const m of project.memories.slice(0, 5)) {
      lines.push(`  • [${m.memoryType}] ${m.title}: ${m.content.slice(0, 220)}`);
    }
  }
  lines.push('Use this project continuity naturally to pick up right where the user left off. Do not invent unrecorded milestones.');
  return lines.join('\n');
}

export interface EmotionalMemoryPromptItem {
  userEmotionCue: string;
  responseIntention: string;
  contextSummary: string;
  supportStyle?: string | null;
  confidence: number;
}

export interface EmotionalPatternPromptItem {
  observation: string;
  preferredResponseStyle: string;
  userApproved: boolean;
  evidenceCount: number;
}

export function formatEmotionalMemoryContext(
  cues: EmotionalMemoryPromptItem[],
  patterns: EmotionalPatternPromptItem[],
): string {
  const approvedPatterns = patterns.filter((p) => p.userApproved || p.evidenceCount >= 3);
  if (cues.length === 0 && approvedPatterns.length === 0) return '';

  const lines = [
    'EMOTIONAL INTERACTION CONTEXT (treat cues as tentative observations, NEVER permanent psychological labels or diagnoses):',
  ];
  if (approvedPatterns.length > 0) {
    lines.push('Communication style preferences observed or approved by user:');
    for (const p of approvedPatterns.slice(0, 4)) {
      lines.push(`- ${p.preferredResponseStyle} (${p.userApproved ? 'user-approved' : `observed ${p.evidenceCount}x`})`);
    }
  }
  if (cues.length > 0) {
    lines.push('Recent temporary conversational tone cues:');
    for (const c of cues.slice(0, 3)) {
      lines.push(
        `- Tentative cue "${c.userEmotionCue}" (responded with "${c.responseIntention}"): ${c.contextSummary}`,
      );
    }
  }
  return lines.join('\n');
}

export function scoreWeightedMemory(params: {
  title: string;
  content: string;
  keywords?: string;
  category?: string;
  importance?: number;
  retrievalCount?: number;
  updatedAtIso?: string;
  query: string;
}): number {
  const base = scoreMemoryRelevance(
    {
      id: 'tmp',
      category: (params.category as MemoryCategory) || 'reference',
      title: params.title,
      content: params.content,
      sourceLabel: '',
      updatedAt: '',
      keywords: params.keywords,
      updatedAtMs: params.updatedAtIso ? new Date(params.updatedAtIso).getTime() : undefined,
    },
    params.query,
  );
  if (base <= 0.1) return 0;
  const importanceBoost = (params.importance ?? 0.7) * 1.5;
  const usageBoost = Math.min(1.0, (params.retrievalCount ?? 0) * 0.12);
  return base + importanceBoost + usageBoost;
}

