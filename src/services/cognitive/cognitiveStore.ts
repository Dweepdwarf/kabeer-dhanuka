/**
 * VISION Cognitive Architecture — Atomic Local JSON Persistence Store.
 *
 * Scoped strictly inside `./data/cognitive/` with path-traversal protection
 * and bounded buffer caps so local storage stays compact and fast.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  createEmptyCognitiveState,
  createInitialEmotionState,
  DEFAULT_COGNITIVE_SETTINGS,
  type CognitiveStateSnapshot,
} from '../../types/cognitive.ts';

const COGNITIVE_DATA_DIR = path.resolve(process.cwd(), 'data', 'cognitive');

const LIMITS = {
  workspaceBuffer: 60,
  metacognitionHistory: 40,
  activity: 200,
  emotionHistory: 60,
  emotionPatterns: 40,
  learningRecords: 200,
  goals: 60,
  performanceHistory: 160,
  improvementProposals: 50,
  reflectionHistory: 30,
  proactiveSuggestions: 25,
  proactiveSentTimestamps: 60,
  unresolvedIssues: 30,
  activeTasks: 30,
} as const;

function ensureDir(): void {
  if (!fs.existsSync(COGNITIVE_DATA_DIR)) {
    fs.mkdirSync(COGNITIVE_DATA_DIR, { recursive: true });
  }
}

function safeScopeKey(rawScope: string): string {
  const cleaned = (rawScope || 'local_workspace')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 64);
  return cleaned || 'local_workspace';
}

function resolveConfinedPath(filename: string): string {
  ensureDir();
  const resolved = path.resolve(COGNITIVE_DATA_DIR, filename);
  if (!resolved.startsWith(COGNITIVE_DATA_DIR + path.sep)) {
    throw new Error('Blocked invalid Cognitive store path.');
  }
  return resolved;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function enforceCognitiveBounds(state: CognitiveStateSnapshot): void {
  const maxAct = Math.max(20, Math.min(LIMITS.activity, state.settings.maxActivityEvents || LIMITS.activity));
  if (state.workspaceBuffer.length > LIMITS.workspaceBuffer) {
    state.workspaceBuffer = state.workspaceBuffer.slice(0, LIMITS.workspaceBuffer);
  }
  if (state.metacognitionHistory.length > LIMITS.metacognitionHistory) {
    state.metacognitionHistory = state.metacognitionHistory.slice(0, LIMITS.metacognitionHistory);
  }
  if (state.activity.length > maxAct) {
    state.activity = state.activity.slice(0, maxAct);
  }
  if (state.emotion.history.length > LIMITS.emotionHistory) {
    state.emotion.history = state.emotion.history.slice(0, LIMITS.emotionHistory);
  }
  if (state.emotion.patterns.length > LIMITS.emotionPatterns) {
    state.emotion.patterns = state.emotion.patterns.slice(0, LIMITS.emotionPatterns);
  }
  if (state.learningRecords.length > LIMITS.learningRecords) {
    state.learningRecords = state.learningRecords.slice(0, LIMITS.learningRecords);
  }
  if (state.goals.length > LIMITS.goals) {
    state.goals = state.goals.slice(0, LIMITS.goals);
  }
  if (state.performanceHistory.length > LIMITS.performanceHistory) {
    state.performanceHistory = state.performanceHistory.slice(0, LIMITS.performanceHistory);
  }
  if (state.improvementProposals.length > LIMITS.improvementProposals) {
    state.improvementProposals = state.improvementProposals.slice(0, LIMITS.improvementProposals);
  }
  if (state.reflectionHistory.length > LIMITS.reflectionHistory) {
    state.reflectionHistory = state.reflectionHistory.slice(0, LIMITS.reflectionHistory);
  }
  if (state.proactiveSuggestions.length > LIMITS.proactiveSuggestions) {
    state.proactiveSuggestions = state.proactiveSuggestions.slice(0, LIMITS.proactiveSuggestions);
  }
  if (state.proactiveSentTimestamps.length > LIMITS.proactiveSentTimestamps) {
    state.proactiveSentTimestamps = state.proactiveSentTimestamps.slice(-LIMITS.proactiveSentTimestamps);
  }
  if (state.unresolvedIssues.length > LIMITS.unresolvedIssues) {
    state.unresolvedIssues = state.unresolvedIssues.slice(0, LIMITS.unresolvedIssues);
  }
  if (state.activeTasks.length > LIMITS.activeTasks) {
    state.activeTasks = state.activeTasks.slice(0, LIMITS.activeTasks);
  }
}

const stateCache = new Map<string, CognitiveStateSnapshot>();

export function loadCognitiveState(scope: string): CognitiveStateSnapshot {
  const key = safeScopeKey(scope);
  const cached = stateCache.get(key);
  if (cached) return cached;

  const filePath = resolveConfinedPath(`${key}.state.json`);
  const base = createEmptyCognitiveState();
  let state: CognitiveStateSnapshot = base;

  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<CognitiveStateSnapshot>;
      const initEmotion = createInitialEmotionState();
      state = {
        ...base,
        ...parsed,
        version: 1,
        settings: { ...DEFAULT_COGNITIVE_SETTINGS, ...(parsed.settings || {}) },
        emotion: {
          ...initEmotion,
          ...(parsed.emotion || {}),
          userEmotionEstimate: {
            ...initEmotion.userEmotionEstimate,
            ...(parsed.emotion?.userEmotionEstimate || {}),
          },
          assistantExpression: {
            ...initEmotion.assistantExpression,
            ...(parsed.emotion?.assistantExpression || {}),
          },
          sphereMapping: {
            ...initEmotion.sphereMapping,
            ...(parsed.emotion?.sphereMapping || {}),
          },
          distribution: parsed.emotion?.distribution || initEmotion.distribution,
          history: Array.isArray(parsed.emotion?.history) ? parsed.emotion.history : [],
          patterns: Array.isArray(parsed.emotion?.patterns) ? parsed.emotion.patterns : [],
        },
        situational: { ...base.situational, ...(parsed.situational || {}) },
        workspaceBuffer: Array.isArray(parsed.workspaceBuffer) ? parsed.workspaceBuffer : [],
        metacognitionHistory: Array.isArray(parsed.metacognitionHistory) ? parsed.metacognitionHistory : [],
        activity: Array.isArray(parsed.activity) ? parsed.activity : [],
        learningRecords: Array.isArray(parsed.learningRecords) ? parsed.learningRecords : [],
        goals: Array.isArray(parsed.goals) ? parsed.goals : [],
        performanceHistory: Array.isArray(parsed.performanceHistory) ? parsed.performanceHistory : [],
        improvementProposals: Array.isArray(parsed.improvementProposals) ? parsed.improvementProposals : [],
        reflectionHistory: Array.isArray(parsed.reflectionHistory) ? parsed.reflectionHistory : [],
        proactiveSuggestions: Array.isArray(parsed.proactiveSuggestions) ? parsed.proactiveSuggestions : [],
        proactiveSentTimestamps: Array.isArray(parsed.proactiveSentTimestamps) ? parsed.proactiveSentTimestamps : [],
        unresolvedIssues: Array.isArray(parsed.unresolvedIssues) ? parsed.unresolvedIssues : [],
        activeTasks: [], // Running tasks do not survive process restart
        behavioralPolicies: {
          ...base.behavioralPolicies,
          ...(parsed.behavioralPolicies || {}),
        },
        continuity: {
          ...base.continuity,
          ...(parsed.continuity || {}),
          sessionRestarts: (parsed.continuity?.sessionRestarts ?? 0) + 1,
        },
      };
      enforceCognitiveBounds(state);
    }
  } catch {
    state = base;
  }

  stateCache.set(key, state);
  return state;
}

type CognitiveSyncListener = (scopeKey: string, state: CognitiveStateSnapshot) => void;
let cognitiveSyncListener: CognitiveSyncListener | null = null;

export function registerCognitiveSyncListener(listener: CognitiveSyncListener | null): void {
  cognitiveSyncListener = listener;
}

export function saveCognitiveState(scope: string, state: CognitiveStateSnapshot): CognitiveStateSnapshot {
  const key = safeScopeKey(scope);
  enforceCognitiveBounds(state);
  state.lastUpdatedAt = new Date().toISOString();
  const filePath = resolveConfinedPath(`${key}.state.json`);
  writeJsonAtomic(filePath, state);
  stateCache.set(key, state);
  if (cognitiveSyncListener) {
    try {
      cognitiveSyncListener(key, state);
    } catch {
      // Never break local cognitive writes if sync mirror fails
    }
  }
  return state;
}

export function clearCognitiveStoreCache(scope?: string): void {
  if (scope) {
    stateCache.delete(safeScopeKey(scope));
  } else {
    stateCache.clear();
  }
}

export function resetCognitiveStateOnDisk(scope: string): CognitiveStateSnapshot {
  const key = safeScopeKey(scope);
  const fresh = createEmptyCognitiveState();
  saveCognitiveState(key, fresh);
  return fresh;
}
