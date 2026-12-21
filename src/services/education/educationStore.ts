/**
 * VISION Education Mode — Atomic Local JSON Persistence Store.
 *
 * Scoped strictly inside `./data/education/` with path-traversal protection.
 * Stores:
 *  - `<scope>.state.json` (settings, subjects, documents metadata, collections,
 *    research reports, question bank, assessments, revision cards, study plan, exams)
 *  - `<scope>.chunks.json` (document chunks + 384-dim embeddings kept separate so
 *    homescreen/dashboard reads stay tiny and fast)
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  createEmptyEducationState,
  DEFAULT_EDUCATION_SETTINGS,
  type DocumentChunk,
  type EducationStateSnapshot,
} from '../../types/education.ts';

const EDUCATION_DATA_DIR = path.resolve(process.cwd(), 'data', 'education');

function ensureDir(): void {
  if (!fs.existsSync(EDUCATION_DATA_DIR)) {
    fs.mkdirSync(EDUCATION_DATA_DIR, { recursive: true });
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
  const resolved = path.resolve(EDUCATION_DATA_DIR, filename);
  if (!resolved.startsWith(EDUCATION_DATA_DIR + path.sep)) {
    throw new Error('Blocked invalid Education store path.');
  }
  return resolved;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

const stateCache = new Map<string, EducationStateSnapshot>();
const chunksCache = new Map<string, DocumentChunk[]>();

export function loadEducationState(scope: string): EducationStateSnapshot {
  const key = safeScopeKey(scope);
  const cached = stateCache.get(key);
  if (cached) return cached;

  const filePath = resolveConfinedPath(`${key}.state.json`);
  let state: EducationStateSnapshot;
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<EducationStateSnapshot>;
      const base = createEmptyEducationState();
      state = {
        ...base,
        ...parsed,
        settings: { ...DEFAULT_EDUCATION_SETTINGS, ...(parsed.settings || {}) },
        subjects: Array.isArray(parsed.subjects) ? parsed.subjects : [],
        documents: Array.isArray(parsed.documents) ? parsed.documents : [],
        collections: Array.isArray(parsed.collections) ? parsed.collections : [],
        researchReports: Array.isArray(parsed.researchReports) ? parsed.researchReports : [],
        questionBank: Array.isArray(parsed.questionBank) ? parsed.questionBank : [],
        assessments: Array.isArray(parsed.assessments) ? parsed.assessments : [],
        revisionCards: Array.isArray(parsed.revisionCards) ? parsed.revisionCards : [],
        studyPlan: Array.isArray(parsed.studyPlan) ? parsed.studyPlan : [],
        exams: Array.isArray(parsed.exams) ? parsed.exams : [],
      };
    } else {
      state = createEmptyEducationState();
    }
  } catch {
    state = createEmptyEducationState();
  }
  stateCache.set(key, state);
  return state;
}

export function saveEducationState(scope: string, state: EducationStateSnapshot): EducationStateSnapshot {
  const key = safeScopeKey(scope);
  state.lastUpdatedAt = new Date().toISOString();
  const filePath = resolveConfinedPath(`${key}.state.json`);
  writeJsonAtomic(filePath, state);
  stateCache.set(key, state);
  return state;
}

export function loadEducationChunks(scope: string): DocumentChunk[] {
  const key = safeScopeKey(scope);
  const cached = chunksCache.get(key);
  if (cached) return cached;

  const filePath = resolveConfinedPath(`${key}.chunks.json`);
  let chunks: DocumentChunk[] = [];
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
      if (Array.isArray(parsed)) chunks = parsed as DocumentChunk[];
    }
  } catch {
    chunks = [];
  }
  chunksCache.set(key, chunks);
  return chunks;
}

export function saveEducationChunks(scope: string, chunks: DocumentChunk[]): void {
  const key = safeScopeKey(scope);
  const filePath = resolveConfinedPath(`${key}.chunks.json`);
  writeJsonAtomic(filePath, chunks);
  chunksCache.set(key, chunks);
}

/** Forces reload from disk (useful in persistence tests). */
export function clearEducationStoreCache(scope?: string): void {
  if (scope) {
    const key = safeScopeKey(scope);
    stateCache.delete(key);
    chunksCache.delete(key);
  } else {
    stateCache.clear();
    chunksCache.clear();
  }
}
