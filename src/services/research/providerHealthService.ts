/**
 * Search Provider Health & Cache Telemetry Tracker.
 * In-memory lightweight metrics for Search Infrastructure settings & `/api/v2/research/health`.
 */

import type { ProviderHealthItem } from './researchTypes.ts';

interface MutableEntry {
  id: string;
  name: string;
  kind: ProviderHealthItem['kind'];
  status: ProviderHealthItem['status'];
  latencyMs: number | null;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  requests: number;
  cacheHits: number;
}

const REGISTRY: MutableEntry[] = [
  { id: 'google_cse', name: 'Google Custom Search JSON API (optional)', kind: 'meta_search', status: 'unconfigured', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'wikipedia', name: 'Wikipedia MediaWiki API', kind: 'public_api', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'wikimedia', name: 'Wikimedia Commons API', kind: 'public_api', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'duckduckgo', name: 'DuckDuckGo Instant Answer', kind: 'public_api', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'hackernews', name: 'Hacker News Algolia API', kind: 'public_api', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'openalex', name: 'OpenAlex', kind: 'academic', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'crossref', name: 'Crossref', kind: 'academic', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'arxiv', name: 'arXiv', kind: 'academic', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'pubmed', name: 'PubMed (NCBI)', kind: 'academic', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'europe_pmc', name: 'Europe PMC', kind: 'academic', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'biorxiv', name: 'bioRxiv (via Europe PMC)', kind: 'academic', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'medrxiv', name: 'medRxiv (via Europe PMC)', kind: 'academic', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'doaj', name: 'DOAJ (Open Access)', kind: 'academic', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'semantic_scholar', name: 'Semantic Scholar', kind: 'academic', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
  { id: 'rss_news', name: 'Live RSS/Atom News Feeds', kind: 'news', status: 'online', latencyMs: null, lastCheckedAt: null, lastSuccessAt: null, lastError: null, requests: 0, cacheHits: 0 },
];

const entryMap = new Map<string, MutableEntry>(REGISTRY.map((e) => [e.id, e]));

let lastSuccessfulSearchAt: string | null = null;

export function recordProviderOutcome(
  id: string,
  outcome: { ok: boolean; latencyMs?: number; error?: string | null; status?: ProviderHealthItem['status'] },
): void {
  const entry = entryMap.get(id);
  if (!entry) return;
  const now = new Date().toISOString();
  entry.requests += 1;
  entry.lastCheckedAt = now;
  if (typeof outcome.latencyMs === 'number' && Number.isFinite(outcome.latencyMs)) {
    entry.latencyMs = Math.max(0, Math.round(outcome.latencyMs));
  }
  if (outcome.ok) {
    entry.status = outcome.status ?? 'online';
    entry.lastSuccessAt = now;
    entry.lastError = null;
    lastSuccessfulSearchAt = now;
  } else {
    entry.status = outcome.status ?? 'degraded';
    entry.lastError = (outcome.error || 'Request failed').slice(0, 180);
  }
}

export function setProviderStatus(id: string, status: ProviderHealthItem['status'], error?: string | null): void {
  const entry = entryMap.get(id);
  if (!entry) return;
  entry.status = status;
  if (error !== undefined) entry.lastError = error;
}

export function recordCacheHit(id: string): void {
  const entry = entryMap.get(id);
  if (entry) entry.cacheHits += 1;
}

export function getProviderHealthList(): ProviderHealthItem[] {
  return REGISTRY.map((e) => ({ ...e }));
}

export function getHealthSummaryMeta(): { lastSuccessfulSearchAt: string | null; totalCacheHits: number } {
  const totalCacheHits = REGISTRY.reduce((acc, e) => acc + e.cacheHits, 0);
  return { lastSuccessfulSearchAt, totalCacheHits };
}
