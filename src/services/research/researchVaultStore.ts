/**
 * Persistent Research Vault Store (JSON in `.data/research-vault.json`).
 *
 * Keeps search history, saved articles/papers, reading list, collections,
 * notes, and recent agent investigations without touching SQLite/Postgres
 * migrations or overwriting existing conversations/memories.
 * Also supports genuine offline search across saved research.
 */

import fs from 'node:fs';
import path from 'node:path';
import type {
  CitationFormat,
  ResearchAgentReport,
  ResearchCollection,
  ResearchHistoryEntry,
  ResearchVaultSnapshot,
  SavedResearchSource,
} from './researchTypes.ts';
import { validateExternalHttpUrl } from './security.ts';

const VAULT_PATH = path.resolve(process.cwd(), '.data', 'research-vault.json');

function emptyVault(): ResearchVaultSnapshot {
  return {
    sources: [],
    collections: [],
    history: [],
    recentInvestigations: [],
  };
}

let vaultCache: ResearchVaultSnapshot | null = null;

function readVault(): ResearchVaultSnapshot {
  if (vaultCache) return vaultCache;
  try {
    if (fs.existsSync(VAULT_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(VAULT_PATH, 'utf8')) as Partial<ResearchVaultSnapshot>;
      vaultCache = {
        sources: Array.isArray(parsed.sources) ? parsed.sources : [],
        collections: Array.isArray(parsed.collections) ? parsed.collections : [],
        history: Array.isArray(parsed.history) ? parsed.history : [],
        recentInvestigations: Array.isArray(parsed.recentInvestigations) ? parsed.recentInvestigations : [],
      };
      return vaultCache;
    }
  } catch {
    // Recover cleanly with empty vault
  }
  vaultCache = emptyVault();
  return vaultCache;
}

function writeVault(next: ResearchVaultSnapshot): void {
  vaultCache = next;
  try {
    const dir = path.dirname(VAULT_PATH);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${VAULT_PATH}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmp, VAULT_PATH);
  } catch {
    // Non-fatal in read-only filesystems
  }
}

export function getResearchVaultSnapshot(): ResearchVaultSnapshot {
  const v = readVault();
  return {
    sources: v.sources,
    collections: v.collections,
    history: v.history.slice(0, 60),
    recentInvestigations: v.recentInvestigations.slice(0, 20),
  };
}

export function recordSearchHistory(entry: {
  kind: ResearchHistoryEntry['kind'];
  query: string;
  resultCount: number;
}): void {
  const q = entry.query.trim();
  if (!q) return;
  const v = readVault();
  const next: ResearchHistoryEntry = {
    id: `rh-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    kind: entry.kind,
    query: q.slice(0, 220),
    resultCount: entry.resultCount,
    at: new Date().toISOString(),
  };
  const deduped = v.history.filter(
    (h) => !(h.kind === next.kind && h.query.toLowerCase() === next.query.toLowerCase()),
  );
  writeVault({ ...v, history: [next, ...deduped].slice(0, 60) });
}

export function recordInvestigation(report: ResearchAgentReport): void {
  if (!report.question) return;
  const v = readVault();
  const filtered = v.recentInvestigations.filter((r) => r.id !== report.id);
  writeVault({ ...v, recentInvestigations: [report, ...filtered].slice(0, 20) });
}

export function saveResearchSource(input: Partial<SavedResearchSource>): {
  ok: boolean;
  source?: SavedResearchSource;
  error?: string;
} {
  const title = (input.title || '').trim().slice(0, 260);
  const url = validateExternalHttpUrl(input.url || '') || '';
  if (!title || !url) {
    return { ok: false, error: 'A valid title and public http/https URL are required.' };
  }
  const v = readVault();
  const existingIdx = v.sources.findIndex((s) => s.url.toLowerCase() === url.toLowerCase());
  const now = new Date().toISOString();
  const source: SavedResearchSource = {
    id: existingIdx >= 0 ? v.sources[existingIdx].id : `src-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    kind: input.kind || 'article',
    title,
    url,
    publisherOrVenue: (input.publisherOrVenue || 'Web Source').slice(0, 140),
    authors: Array.isArray(input.authors) ? input.authors.slice(0, 12) : undefined,
    publishedAt: input.publishedAt ?? null,
    accessedAt: input.accessedAt || now,
    summary: (input.summary || '').slice(0, 2400),
    abstract: input.abstract ? input.abstract.slice(0, 4000) : null,
    doi: input.doi || null,
    pdfUrl: input.pdfUrl ? validateExternalHttpUrl(input.pdfUrl) : null,
    citationCount: typeof input.citationCount === 'number' ? input.citationCount : null,
    openAccess: typeof input.openAccess === 'boolean' ? input.openAccess : undefined,
    publicationType: input.publicationType,
    credibility: input.credibility,
    collectionId: input.collectionId ?? (existingIdx >= 0 ? v.sources[existingIdx].collectionId : null),
    readingList: input.readingList ?? (existingIdx >= 0 ? v.sources[existingIdx].readingList : true),
    read: input.read ?? (existingIdx >= 0 ? v.sources[existingIdx].read : false),
    notes: input.notes ?? (existingIdx >= 0 ? v.sources[existingIdx].notes : ''),
    tags: Array.isArray(input.tags) ? input.tags.slice(0, 12) : (existingIdx >= 0 ? v.sources[existingIdx].tags : []),
    savedAt: existingIdx >= 0 ? v.sources[existingIdx].savedAt : now,
  };

  const nextSources =
    existingIdx >= 0
      ? v.sources.map((s, i) => (i === existingIdx ? source : s))
      : [source, ...v.sources].slice(0, 250);
  writeVault({ ...v, sources: nextSources });
  return { ok: true, source };
}

export function updateResearchSource(
  id: string,
  patch: Partial<Pick<SavedResearchSource, 'notes' | 'tags' | 'collectionId' | 'readingList' | 'read'>>,
): SavedResearchSource | null {
  const v = readVault();
  const idx = v.sources.findIndex((s) => s.id === id);
  if (idx < 0) return null;
  const updated: SavedResearchSource = {
    ...v.sources[idx],
    ...(typeof patch.notes === 'string' ? { notes: patch.notes.slice(0, 8000) } : {}),
    ...(Array.isArray(patch.tags) ? { tags: patch.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 12) } : {}),
    ...(patch.collectionId !== undefined ? { collectionId: patch.collectionId } : {}),
    ...(typeof patch.readingList === 'boolean' ? { readingList: patch.readingList } : {}),
    ...(typeof patch.read === 'boolean' ? { read: patch.read } : {}),
  };
  const nextSources = v.sources.map((s, i) => (i === idx ? updated : s));
  writeVault({ ...v, sources: nextSources });
  return updated;
}

export function deleteResearchSource(id: string): boolean {
  const v = readVault();
  const next = v.sources.filter((s) => s.id !== id);
  if (next.length === v.sources.length) return false;
  writeVault({ ...v, sources: next });
  return true;
}

export function createResearchCollection(name: string, description = ''): ResearchCollection | null {
  const clean = name.trim().slice(0, 80);
  if (!clean) return null;
  const v = readVault();
  const col: ResearchCollection = {
    id: `col-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    name: clean,
    description: description.trim().slice(0, 240),
    createdAt: new Date().toISOString(),
  };
  writeVault({ ...v, collections: [col, ...v.collections].slice(0, 50) });
  return col;
}

export function deleteResearchCollection(id: string): boolean {
  const v = readVault();
  const nextCols = v.collections.filter((c) => c.id !== id);
  if (nextCols.length === v.collections.length) return false;
  const nextSources = v.sources.map((s) => (s.collectionId === id ? { ...s, collectionId: null } : s));
  writeVault({ ...v, collections: nextCols, sources: nextSources });
  return true;
}

export function searchOfflineVault(query: string): {
  sources: SavedResearchSource[];
  investigations: ResearchAgentReport[];
} {
  const v = readVault();
  const q = query.trim().toLowerCase();
  if (!q) {
    return { sources: v.sources.slice(0, 20), investigations: v.recentInvestigations.slice(0, 8) };
  }
  const tokens = q.split(/\s+/).filter((t) => t.length > 1);
  const scoreText = (haystack: string) => {
    const low = haystack.toLowerCase();
    let score = 0;
    if (low.includes(q)) score += 4;
    for (const tok of tokens) {
      if (low.includes(tok)) score += 1;
    }
    return score;
  };
  const sources = v.sources
    .map((s) => ({
      s,
      score: scoreText(`${s.title} ${s.summary} ${s.abstract || ''} ${s.notes} ${s.tags.join(' ')} ${(s.authors || []).join(' ')} ${s.publisherOrVenue}`),
    }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.s);
  const investigations = v.recentInvestigations
    .map((r) => ({ r, score: scoreText(`${r.question} ${r.summary}`) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.r);
  return { sources, investigations };
}

function yearOf(dateStr?: string | null): string {
  if (!dateStr) return 'n.d.';
  const m = /\b(19|20)\d{2}\b/.exec(dateStr);
  return m ? m[0] : 'n.d.';
}

function formatAuthors(authors: string[] | undefined, style: CitationFormat): string {
  if (!authors || authors.length === 0) return '';
  if (style === 'bibtex') return authors.join(' and ');
  if (authors.length === 1) return authors[0];
  if (authors.length === 2) return `${authors[0]} & ${authors[1]}`;
  return `${authors[0]} et al.`;
}

/**
 * Formats citations strictly from real stored metadata — NEVER invents DOI numbers or dates.
 */
export function formatCitation(source: SavedResearchSource, format: CitationFormat, index = 1): string {
  const year = yearOf(source.publishedAt);
  const authors = formatAuthors(source.authors, format) || source.publisherOrVenue;
  const accessed = source.accessedAt ? source.accessedAt.slice(0, 10) : '';
  const doiPart = source.doi ? `https://doi.org/${source.doi}` : source.url;

  switch (format) {
    case 'apa':
      return `${authors} (${year}). ${source.title}. ${source.publisherOrVenue}. ${doiPart}`;
    case 'mla':
      return `${authors}. "${source.title}." ${source.publisherOrVenue}, ${year}, ${doiPart}. Accessed ${accessed}.`;
    case 'ieee':
      return `[${index}] ${authors}, "${source.title}," ${source.publisherOrVenue}, ${year}. [Online]. Available: ${doiPart}`;
    case 'chicago':
      return `${authors}. "${source.title}." ${source.publisherOrVenue}. ${year}. ${doiPart}.`;
    case 'harvard':
      return `${authors} (${year}) '${source.title}', ${source.publisherOrVenue}. Available at: ${doiPart} (Accessed: ${accessed || 'n.d.'}).`;
    case 'bibtex': {
      const key = `${(source.authors?.[0] || source.publisherOrVenue).split(/\s+/).pop()?.replace(/[^a-z0-9]/gi, '') || 'ref'}${year === 'n.d.' ? '' : year}`;
      const type = source.kind === 'paper' ? 'article' : 'misc';
      return `@${type}{${key}_${index},\n  title = {${source.title}},\n  author = {${authors}},\n  ${source.kind === 'paper' ? 'journal' : 'howpublished'} = {${source.publisherOrVenue}},\n  year = {${year === 'n.d.' ? '' : year}},${source.doi ? `\n  doi = {${source.doi}},` : ''}\n  url = {${source.url}}\n}`;
    }
    case 'ris': {
      const ty = source.kind === 'paper' ? 'JOUR' : source.kind === 'article' ? 'NEWS' : 'ELEC';
      const lines = [`TY  - ${ty}`, `TI  - ${source.title}`];
      if (source.authors && source.authors.length > 0) {
        for (const a of source.authors) lines.push(`AU  - ${a}`);
      } else {
        lines.push(`AU  - ${source.publisherOrVenue}`);
      }
      lines.push(`JO  - ${source.publisherOrVenue}`);
      if (year !== 'n.d.') lines.push(`PY  - ${year}`);
      if (source.doi) lines.push(`DO  - ${source.doi}`);
      lines.push(`UR  - ${source.url}`);
      if (accessed) lines.push(`Y2  - ${accessed}`);
      lines.push('ER  - ');
      return lines.join('\n');
    }
  }
}

export function exportCitationsBundle(sourceIds: string[], format: CitationFormat): string {
  const v = readVault();
  const targets =
    sourceIds.length > 0
      ? v.sources.filter((s) => sourceIds.includes(s.id))
      : v.sources;
  const sep = format === 'bibtex' || format === 'ris' ? '\n\n' : '\n';
  return targets.map((s, i) => formatCitation(s, format, i + 1)).join(sep);
}
