/**
 * VISION Global Live Web Search & Safe Webpage Reader.
 *
 * Provider-independent architecture (zero FreeSearch, zero scraping, zero anti-bot bypass):
 *   1. Direct browser search links default to genuine Google Search (`buildGoogleSearchUrl`).
 *   2. Optional official Google Custom Search JSON API (when GOOGLE_CSE_API_KEY & GOOGLE_CSE_CX are set server-side).
 *   3. Free open public APIs (zero API keys required):
 *      - Wikipedia MediaWiki API
 *      - Wikimedia Commons / REST API
 *      - DuckDuckGo Instant Answer JSON API
 *      - Hacker News Algolia Search API
 *      - OpenAlex Works API
 *
 * Security:
 *   - Never scrapes search-result HTML pages or bypasses website protections.
 *   - Webpage reader validates every URL and every redirect hop (up to 3 hops)
 *     against strict IPv4/IPv6 SSRF rules, strips scripts/styles, caps body size,
 *     and runs `guardUntrustedData` prompt-injection detection.
 */

import { guardUntrustedData } from '../pcControl/policyEngine.ts';
import type {
  GoogleCsePublicStatus,
  SearchCategory,
  SearchProviderId,
  WebpageReadResult,
  WebSearchResponse,
  WebSearchResult,
} from './researchTypes.ts';
import {
  classifyDomainCredibility,
  extractDomain,
  fetchWithRetry,
  readResponseTextCapped,
  stripHtmlToText,
  stripTagsSingleLine,
  TtlCache,
  validateExternalHttpUrl,
} from './security.ts';
import { recordCacheHit, recordProviderOutcome } from './providerHealthService.ts';

export type GoogleSearchVertical = 'all' | 'images' | 'videos' | 'news' | 'maps' | 'shopping';

/**
 * Constructs a genuine Google Search URL for the selected vertical.
 * Used directly by the desktop browser shell and chat search links.
 */
export function buildGoogleSearchUrl(
  query: string,
  vertical: GoogleSearchVertical = 'all',
): string {
  const q = encodeURIComponent((query || '').trim());
  if (!q) return 'https://www.google.com/';
  switch (vertical) {
    case 'images':
      return `https://www.google.com/search?tbm=isch&q=${q}`;
    case 'videos':
      return `https://www.google.com/search?tbm=vid&q=${q}`;
    case 'news':
      return `https://www.google.com/search?tbm=nws&q=${q}`;
    case 'shopping':
      return `https://www.google.com/search?tbm=shop&q=${q}`;
    case 'maps':
      return `https://www.google.com/maps/search/${q}`;
    case 'all':
    default:
      return `https://www.google.com/search?q=${q}`;
  }
}

export function isGoogleCseConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CSE_API_KEY?.trim() && process.env.GOOGLE_CSE_CX?.trim());
}

export function getGoogleCsePublicStatus(): GoogleCsePublicStatus {
  const hasApiKey = Boolean(process.env.GOOGLE_CSE_API_KEY?.trim());
  const hasCx = Boolean(process.env.GOOGLE_CSE_CX?.trim());
  const configured = hasApiKey && hasCx;
  return {
    configured,
    hasApiKey,
    hasCx,
    status: configured ? 'online' : 'unconfigured',
    message: configured
      ? 'Official Google Custom Search JSON API is configured server-side.'
      : 'Browser searches use Google directly. Set optional GOOGLE_CSE_API_KEY and GOOGLE_CSE_CX on the server for structured AI web results alongside open public APIs.',
  };
}

async function searchGoogleCse(options: {
  query: string;
  category: SearchCategory;
  limit: number;
  timeRange?: 'day' | 'week' | 'month' | 'year' | '';
}): Promise<{ ok: boolean; results: WebSearchResult[]; error?: string }> {
  const apiKey = process.env.GOOGLE_CSE_API_KEY?.trim();
  const cx = process.env.GOOGLE_CSE_CX?.trim();
  if (!apiKey || !cx) {
    return { ok: false, results: [], error: 'Google Custom Search API is not configured.' };
  }
  const started = Date.now();
  try {
    const params = new URLSearchParams({
      key: apiKey,
      cx,
      q: options.query,
      num: String(Math.max(1, Math.min(options.limit, 10))),
    });
    if (options.timeRange === 'day') params.set('dateRestrict', 'd1');
    else if (options.timeRange === 'week') params.set('dateRestrict', 'w1');
    else if (options.timeRange === 'month') params.set('dateRestrict', 'm1');
    else if (options.timeRange === 'year') params.set('dateRestrict', 'y1');
    const url = `https://www.googleapis.com/customsearch/v1?${params.toString()}`;
    const res = await fetchWithRetry(url, { headers: { Accept: 'application/json' } }, { timeoutMs: 8000, retries: 1 });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      recordProviderOutcome('google_cse', { ok: false, latencyMs, error: `HTTP ${res.status}` });
      return { ok: false, results: [], error: `Google Custom Search HTTP ${res.status}` };
    }
    const data = (await res.json()) as {
      items?: Array<{
        title?: string;
        link?: string;
        snippet?: string;
        displayLink?: string;
      }>;
    };
    const accessedAt = new Date().toISOString();
    const results: WebSearchResult[] = [];
    for (const item of data.items ?? []) {
      const valid = validateExternalHttpUrl(item.link || '');
      if (!valid || !item.title) continue;
      results.push({
        id: makeId('gcse', results.length, valid),
        title: stripTagsSingleLine(item.title),
        url: valid,
        domain: extractDomain(valid),
        snippet: stripTagsSingleLine(item.snippet || '').slice(0, 360),
        publishedAt: null,
        accessedAt,
        provider: 'google_cse',
        sourceEngine: 'Google Custom Search',
        category: options.category,
        credibility: classifyDomainCredibility(valid),
        evidenceTier: 'search_snippet',
      });
    }
    recordProviderOutcome('google_cse', { ok: true, latencyMs });
    return { ok: results.length > 0, results };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Google Custom Search request failed.';
    recordProviderOutcome('google_cse', { ok: false, latencyMs: Date.now() - started, error: msg });
    return { ok: false, results: [], error: msg };
  }
}

const searchCache = new TtlCache<WebSearchResponse>(5 * 60 * 1000, 120);
const pageCache = new TtlCache<WebpageReadResult>(10 * 60 * 1000, 60);

function makeId(provider: string, idx: number, url: string): string {
  const hash = url.replace(/[^a-z0-9]/gi, '').slice(-16) || String(idx);
  return `web-${provider}-${idx}-${hash}`;
}

function credibilityRank(tier: WebSearchResult['credibility']): number {
  switch (tier) {
    case 'primary_academic':
      return 6;
    case 'official_docs':
      return 5;
    case 'encyclopedic':
      return 4;
    case 'established_media':
      return 4;
    case 'community':
      return 2;
    default:
      return 1;
  }
}

const QUERY_STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was',
  'one', 'our', 'out', 'has', 'have', 'been', 'were', 'they', 'their', 'what', 'when',
  'where', 'who', 'whom', 'why', 'how', 'with', 'about', 'into', 'from', 'that', 'this',
  'these', 'those', 'latest', 'new', 'news', 'today', 'find', 'search', 'web', 'online',
  'info', 'information', 'tell', 'show', 'give', 'best', 'top', 'current', 'recent',
  'update', 'updates', 'developments', 'development', 'more', 'some', 'any', 'very',
  'site', 'com', 'org', 'net', 'www', 'http', 'https', 'buy', 'price', 'specs',
]);

export function extractSiteConstraint(query: string): string | null {
  const m = /\bsite:([a-z0-9.-]+\.[a-z]{2,})/i.exec(query || '');
  return m ? m[1].toLowerCase().replace(/^www\./, '') : null;
}

function recencyBonus(publishedAt: string | null | undefined): number {
  if (!publishedAt) return 0;
  const ts = Date.parse(publishedAt);
  if (!Number.isFinite(ts)) return 0;
  const ageDays = (Date.now() - ts) / 86_400_000;
  if (ageDays < 0 || ageDays > 3650) return 0;
  if (ageDays <= 3) return 4;
  if (ageDays <= 14) return 2.5;
  if (ageDays <= 90) return 1.2;
  if (ageDays <= 365) return 0.4;
  return -0.5;
}

export function filterAndRankWebResults(
  query: string,
  results: WebSearchResult[],
  limit: number,
  options?: { category?: SearchCategory; preferRecent?: boolean },
): WebSearchResult[] {
  if (results.length === 0) return [];
  const siteConstraint = extractSiteConstraint(query);
  const queryWithoutSite = query.replace(/\bsite:[^\s]+/gi, ' ').trim();
  const rawTokens = queryWithoutSite
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2);
  const keywords = Array.from(new Set(rawTokens.filter((t) => !QUERY_STOPWORDS.has(t))));

  // If a site: constraint is present, strictly keep matching hostnames only
  const domainFiltered = siteConstraint
    ? results.filter((item) => {
        const host = (item.domain || '').toLowerCase().replace(/^www\./, '');
        return host === siteConstraint || host.endsWith(`.${siteConstraint}`);
      })
    : options?.category === 'shopping'
      ? results.filter((item) => {
          const host = (item.domain || '').toLowerCase();
          return !host.includes('wikipedia.org') && !host.includes('wikimedia.org');
        })
      : results;

  if (domainFiltered.length === 0) return [];
  if (keywords.length === 0) return domainFiltered.slice(0, limit);

  const scored = domainFiltered.map((item, idx) => {
    const titleLow = (item.title || '').toLowerCase();
    const snippetLow = (item.snippet || '').toLowerCase();
    const urlLow = (item.url || '').toLowerCase();
    let matchCount = 0;
    let kwScore = 0;
    for (const kw of keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // Allow simple singular/plural suffix matching (e.g. sweater / sweaters)
      const re = new RegExp(`\\b${escaped}s?\\b`, 'i');
      const inTitle = re.test(titleLow);
      const inSnippet = re.test(snippetLow);
      const inUrl = re.test(urlLow);
      if (inTitle || inSnippet || inUrl) {
        matchCount += 1;
        kwScore += (inTitle ? 4.5 : 0) + (inSnippet ? 2.2 : 0) + (inUrl ? 1.2 : 0);
      }
    }
    const credScore = credibilityRank(item.credibility) * 0.7;
    const recScore = options?.preferRecent ? recencyBonus(item.publishedAt) * 1.3 : recencyBonus(item.publishedAt) * 0.35;
    // Slightly boost Brave/Google/DDG/Wikipedia over noisy datacenter-poisoned Bing when tied
    const engLow = (item.sourceEngine || '').toLowerCase();
    const engBonus =
      engLow.includes('brave') || engLow.includes('google') || engLow.includes('duckduckgo')
        ? 0.9
        : engLow.includes('wikipedia') && options?.category !== 'shopping'
          ? 0.5
          : engLow.includes('bing')
            ? -0.35
            : 0;
    return { item, idx, matchCount, score: kwScore + credScore + recScore + engBonus };
  });

  // For site-constrained shopping queries, allow a single domain hit if title/url matches at least one keyword
  const relevant = scored.filter((s) => s.matchCount > 0);
  if (relevant.length === 0) {
    return [];
  }
  relevant.sort((a, b) => {
    if (b.matchCount !== a.matchCount && keywords.length >= 2) {
      // Favor results covering more distinct query keywords
      if (Math.abs(b.score - a.score) < 3) return b.matchCount - a.matchCount;
    }
    if (b.score !== a.score) return b.score - a.score;
    return a.idx - b.idx;
  });
  return relevant.slice(0, limit).map((s) => s.item);
}

/**
 * Zero-key live web search powered strictly by official free public APIs:
 *   - Wikipedia MediaWiki API
 *   - Wikimedia Commons REST/API (educational / media / heritage context)
 *   - DuckDuckGo Instant Answer JSON API
 *   - Hacker News Algolia Search API
 *   - OpenAlex public scholarly index
 */
export async function searchPublicApis(
  query: string,
  category: SearchCategory,
  limit: number,
): Promise<{ results: WebSearchResult[]; errors: string[] }> {
  const results: WebSearchResult[] = [];
  const errors: string[] = [];
  const accessedAt = new Date().toISOString();
  const qClean = query.trim();

  const tasks: Array<Promise<void>> = [];

  // 1. Wikipedia official MediaWiki API
  tasks.push(
    (async () => {
      const started = Date.now();
      try {
        const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(qClean)}&srlimit=4&format=json&origin=*`;
        const res = await fetchWithRetry(url, {
          headers: { 'User-Agent': 'JARVIS-Global-Search/1.0 (+public-api)' },
        });
        const latencyMs = Date.now() - started;
        if (!res.ok) {
          recordProviderOutcome('wikipedia', { ok: false, latencyMs, error: `HTTP ${res.status}` });
          errors.push(`Wikipedia API HTTP ${res.status}`);
          return;
        }
        const data = (await res.json()) as {
          query?: { search?: Array<{ title?: string; pageid?: number; snippet?: string; timestamp?: string }> };
        };
        recordProviderOutcome('wikipedia', { ok: true, latencyMs });
        for (const item of data.query?.search ?? []) {
          if (!item.title) continue;
          const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`;
          results.push({
            id: makeId('public-wp', results.length, pageUrl),
            title: stripTagsSingleLine(item.title),
            url: pageUrl,
            domain: 'en.wikipedia.org',
            snippet: stripTagsSingleLine(item.snippet || '').slice(0, 320),
            publishedAt: item.timestamp || null,
            accessedAt,
            provider: 'public',
            sourceEngine: 'Wikipedia',
            category,
            credibility: 'encyclopedic',
            evidenceTier: 'search_snippet',
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'unreachable';
        recordProviderOutcome('wikipedia', { ok: false, latencyMs: Date.now() - started, error: msg });
        errors.push(`Wikipedia: ${msg}`);
      }
    })(),
  );

  // 2. Wikimedia Commons API (useful for general, science, education, world affairs)
  if (category === 'general' || category === 'science' || category === 'education' || category === 'world_affairs') {
    tasks.push(
      (async () => {
        const started = Date.now();
        try {
          const url = `https://commons.wikimedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(qClean)}&srnamespace=0&srlimit=2&format=json&origin=*`;
          const res = await fetchWithRetry(url, {
            headers: { 'User-Agent': 'JARVIS-Global-Search/1.0 (+public-api)' },
          }, { timeoutMs: 5500, retries: 0 });
          const latencyMs = Date.now() - started;
          if (!res.ok) {
            recordProviderOutcome('wikimedia', { ok: false, latencyMs, error: `HTTP ${res.status}` });
            return;
          }
          const data = (await res.json()) as {
            query?: { search?: Array<{ title?: string; snippet?: string; timestamp?: string }> };
          };
          recordProviderOutcome('wikimedia', { ok: true, latencyMs });
          for (const item of data.query?.search ?? []) {
            if (!item.title) continue;
            const pageUrl = `https://commons.wikimedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`;
            results.push({
              id: makeId('public-wm', results.length, pageUrl),
              title: `${stripTagsSingleLine(item.title)} (Wikimedia)`,
              url: pageUrl,
              domain: 'commons.wikimedia.org',
              snippet: stripTagsSingleLine(item.snippet || '').slice(0, 260) || 'Public-domain/open Wikimedia reference page.',
              publishedAt: item.timestamp || null,
              accessedAt,
              provider: 'public',
              sourceEngine: 'Wikimedia',
              category,
              credibility: 'encyclopedic',
              evidenceTier: 'search_snippet',
            });
          }
        } catch (err) {
          recordProviderOutcome('wikimedia', { ok: false, latencyMs: Date.now() - started, error: err instanceof Error ? err.message : 'unreachable' });
        }
      })(),
    );
  }

  // 3. DuckDuckGo Instant Answer JSON API
  tasks.push(
    (async () => {
      const started = Date.now();
      try {
        const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(qClean)}&format=json&no_redirect=1&no_html=1&skip_disambig=1`;
        const res = await fetchWithRetry(url, {
          headers: { 'User-Agent': 'JARVIS-Global-Search/1.0 (+public-api)' },
        }, { timeoutMs: 6000, retries: 0 });
        const latencyMs = Date.now() - started;
        if (!res.ok) {
          recordProviderOutcome('duckduckgo', { ok: false, latencyMs, error: `HTTP ${res.status}` });
          return;
        }
        recordProviderOutcome('duckduckgo', { ok: true, latencyMs });
        const data = (await res.json()) as {
          Heading?: string;
          AbstractText?: string;
          AbstractURL?: string;
          AbstractSource?: string;
          RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
        };
        if (data.AbstractURL && data.AbstractText) {
          const valid = validateExternalHttpUrl(data.AbstractURL);
          if (valid) {
            results.push({
              id: makeId('public-ddg', results.length, valid),
              title: stripTagsSingleLine(data.Heading || data.AbstractSource || qClean),
              url: valid,
              domain: extractDomain(valid),
              snippet: stripTagsSingleLine(data.AbstractText).slice(0, 340),
              publishedAt: null,
              accessedAt,
              provider: 'public',
              sourceEngine: 'DuckDuckGo Instant Answer',
              category,
              credibility: classifyDomainCredibility(valid),
              evidenceTier: 'search_snippet',
            });
          }
        }
        for (const rt of (data.RelatedTopics ?? []).slice(0, 2)) {
          if (!rt.FirstURL || !rt.Text) continue;
          const valid = validateExternalHttpUrl(rt.FirstURL);
          if (!valid) continue;
          results.push({
            id: makeId('public-ddg-rel', results.length, valid),
            title: stripTagsSingleLine(rt.Text.split(' - ')[0] || rt.Text).slice(0, 120),
            url: valid,
            domain: extractDomain(valid),
            snippet: stripTagsSingleLine(rt.Text).slice(0, 300),
            publishedAt: null,
            accessedAt,
            provider: 'public',
            sourceEngine: 'DuckDuckGo Instant Answer',
            category,
            credibility: classifyDomainCredibility(valid),
            evidenceTier: 'search_snippet',
          });
        }
      } catch (err) {
        recordProviderOutcome('duckduckgo', { ok: false, latencyMs: Date.now() - started, error: err instanceof Error ? err.message : 'unreachable' });
      }
    })(),
  );

  // 4. Hacker News Algolia Search API
  if (
    category === 'general' ||
    category === 'technology' ||
    category === 'software_ai' ||
    category === 'tutorials' ||
    category === 'current_events' ||
    category === 'business' ||
    category === 'shopping'
  ) {
    tasks.push(
      (async () => {
        const started = Date.now();
        try {
          const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(qClean)}&tags=story&hitsPerPage=4`;
          const res = await fetchWithRetry(url, {
            headers: { 'User-Agent': 'JARVIS-Global-Search/1.0 (+public-api)' },
          });
          const latencyMs = Date.now() - started;
          if (!res.ok) {
            recordProviderOutcome('hackernews', { ok: false, latencyMs, error: `HTTP ${res.status}` });
            return;
          }
          recordProviderOutcome('hackernews', { ok: true, latencyMs });
          const data = (await res.json()) as {
            hits?: Array<{ title?: string; url?: string; objectID?: string; created_at?: string; points?: number; num_comments?: number }>;
          };
          for (const hit of data.hits ?? []) {
            if (!hit.title) continue;
            const rawUrl = hit.url || (hit.objectID ? `https://news.ycombinator.com/item?id=${hit.objectID}` : '');
            const valid = validateExternalHttpUrl(rawUrl);
            if (!valid) continue;
            results.push({
              id: makeId('public-hn', results.length, valid),
              title: stripTagsSingleLine(hit.title),
              url: valid,
              domain: extractDomain(valid),
              snippet: `Referenced on Hacker News (${hit.points ?? 0} points, ${hit.num_comments ?? 0} comments). Open the original article to verify details.`,
              publishedAt: hit.created_at || null,
              accessedAt,
              provider: 'public',
              sourceEngine: 'Hacker News',
              category,
              credibility: classifyDomainCredibility(valid),
              evidenceTier: 'search_snippet',
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'unreachable';
          recordProviderOutcome('hackernews', { ok: false, latencyMs: Date.now() - started, error: msg });
          errors.push(`HN Search: ${msg}`);
        }
      })(),
    );
  }

  // 5. OpenAlex public scholarly index
  if (
    category === 'science' ||
    category === 'psychology' ||
    category === 'education' ||
    category === 'health' ||
    category === 'general' ||
    category === 'business'
  ) {
    tasks.push(
      (async () => {
        const started = Date.now();
        try {
          const url = `https://api.openalex.org/works?search=${encodeURIComponent(qClean)}&per-page=3&sort=relevance_score:desc&mailto=vision-research@example.com`;
          const res = await fetchWithRetry(url, {
            headers: { 'User-Agent': 'JARVIS-Global-Search/1.0 (mailto:vision-research@example.com)' },
          });
          const latencyMs = Date.now() - started;
          if (!res.ok) {
            recordProviderOutcome('openalex', { ok: false, latencyMs, error: `HTTP ${res.status}` });
            return;
          }
          recordProviderOutcome('openalex', { ok: true, latencyMs });
          const data = (await res.json()) as {
            results?: Array<{
              id?: string;
              title?: string;
              publication_date?: string;
              doi?: string;
              cited_by_count?: number;
              primary_location?: { landing_page_url?: string; source?: { display_name?: string } };
            }>;
          };
          for (const w of data.results ?? []) {
            if (!w.title) continue;
            const rawUrl = w.doi || w.primary_location?.landing_page_url || w.id || '';
            const valid = validateExternalHttpUrl(rawUrl);
            if (!valid) continue;
            const venue = w.primary_location?.source?.display_name || 'OpenAlex Scholarly Index';
            results.push({
              id: makeId('public-oa', results.length, valid),
              title: stripTagsSingleLine(w.title),
              url: valid,
              domain: extractDomain(valid),
              snippet: `${venue}${typeof w.cited_by_count === 'number' ? ` · ${w.cited_by_count} citations` : ''}. Primary scholarly record.`,
              publishedAt: w.publication_date || null,
              accessedAt,
              provider: 'public',
              sourceEngine: 'OpenAlex',
              category,
              credibility: 'primary_academic',
              evidenceTier: 'search_snippet',
            });
          }
        } catch (err) {
          recordProviderOutcome('openalex', { ok: false, latencyMs: Date.now() - started, error: err instanceof Error ? err.message : 'unreachable' });
        }
      })(),
    );
  }

  await Promise.all(tasks);

  // Deduplicate by normalized URL and gently prioritize higher credibility tiers
  const seen = new Set<string>();
  const deduped = results.filter((r) => {
    const key = r.url.replace(/\/+$/, '').toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  deduped.sort((a, b) => credibilityRank(b.credibility) - credibilityRank(a.credibility));
  return { results: deduped.slice(0, limit), errors };
}

export async function performWebSearch(options: {
  query: string;
  category?: SearchCategory;
  preferredProvider?: SearchProviderId;
  region?: string;
  timeRange?: 'day' | 'week' | 'month' | 'year' | '';
  mode?: string;
  engines?: string;
  preferRecent?: boolean;
  instantAnswer?: boolean;
  limit?: number;
  forceRefresh?: boolean;
  scopeKey?: string;
}): Promise<WebSearchResponse> {
  const scope = (options.scopeKey || '').trim() || 'local_workspace';
  const query = (options.query || '').trim();
  const category: SearchCategory = options.category || 'general';
  const region = (options.region || 'in-en').trim();
  const preferred: SearchProviderId = options.preferredProvider || 'auto';
  const limit = Math.max(1, Math.min(options.limit ?? 12, 20));
  const accessedAt = new Date().toISOString();
  const googleCseConfigured = isGoogleCseConfigured();

  if (!query) {
    return {
      ok: false,
      query: '',
      category,
      region,
      providerUsed: 'public',
      providersTried: [],
      results: [],
      errors: ['Search query is required.'],
      errorCode: 'no_results',
      cached: false,
      accessedAt,
      googleCseConfigured,
      searchProviderConfigured: googleCseConfigured,
    };
  }

  const cacheKey = `${scope}|${preferred}|${region}|${category}|${limit}|${options.timeRange || ''}|${options.preferRecent ? '1' : '0'}|${query.toLowerCase()}`;
  if (!options.forceRefresh) {
    const hit = searchCache.get(cacheKey);
    if (hit) {
      recordCacheHit(hit.providerUsed === 'google_cse' ? 'google_cse' : 'wikipedia');
      return { ...hit, cached: true };
    }
  }

  const providersTried: string[] = [];
  const errors: string[] = [];

  // 1. Optional official Google Custom Search JSON API (when configured server-side)
  if (preferred === 'google_cse' || (preferred === 'auto' && googleCseConfigured)) {
    providersTried.push('google_cse');
    const gRes = await searchGoogleCse({
      query,
      category,
      limit: Math.min(limit, 10),
      timeRange: options.timeRange,
    });
    if (gRes.error) errors.push(gRes.error);
    if (gRes.ok && gRes.results.length > 0) {
      const relevantResults = filterAndRankWebResults(query, gRes.results, limit, {
        category,
        preferRecent: options.preferRecent,
      });
      if (relevantResults.length > 0) {
        const payload: WebSearchResponse = {
          ok: true,
          query,
          category,
          region,
          providerUsed: 'google_cse',
          providersTried,
          results: relevantResults,
          instantAnswer: null,
          errors,
          errorCode: null,
          cached: false,
          accessedAt,
          googleCseConfigured: true,
          searchProviderConfigured: true,
        };
        searchCache.set(cacheKey, payload);
        return payload;
      }
    }
    if (preferred === 'google_cse') {
      return {
        ok: false,
        query,
        category,
        region,
        providerUsed: 'google_cse',
        providersTried,
        results: [],
        instantAnswer: null,
        errors: errors.length ? errors : ['Google Custom Search returned no results.'],
        errorCode: googleCseConfigured ? 'no_results' : 'unconfigured',
        cached: false,
        accessedAt,
        googleCseConfigured,
        searchProviderConfigured: googleCseConfigured,
      };
    }
  }

  // 2. Zero-key free official public APIs (Wikipedia, Wikimedia, DDG Instant Answer, Hacker News, OpenAlex)
  providersTried.push('public');
  const pub = await searchPublicApis(query, category, limit);
  errors.push(...pub.errors);

  if (pub.results.length > 0) {
    const payload: WebSearchResponse = {
      ok: true,
      query,
      category,
      region,
      providerUsed: 'public',
      providersTried,
      results: pub.results,
      instantAnswer: null,
      errors,
      errorCode: null,
      cached: false,
      accessedAt,
      googleCseConfigured,
      searchProviderConfigured: googleCseConfigured,
    };
    searchCache.set(cacheKey, payload);
    return payload;
  }

  return {
    ok: false,
    query,
    category,
    region,
    providerUsed: 'public',
    providersTried,
    results: [],
    instantAnswer: null,
    errors: errors.length ? errors : ['No search results returned from reachable sources.'],
    errorCode: 'no_results',
    cached: false,
    accessedAt,
    googleCseConfigured,
    searchProviderConfigured: googleCseConfigured,
  };
}

function extractMeta(html: string, nameOrProp: string): string | null {
  const re1 = new RegExp(
    `<meta[^>]+(?:name|property)=["']${nameOrProp}["'][^>]+content=["']([^"']+)["'][^>]*>`,
    'i',
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']${nameOrProp}["'][^>]*>`,
    'i',
  );
  const m = re1.exec(html) || re2.exec(html);
  return m?.[1] ? stripTagsSingleLine(m[1]).slice(0, 240) : null;
}

function extractHeadings(html: string): string[] {
  const out: string[] = [];
  const re = /<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null && out.length < 12) {
    const text = stripTagsSingleLine(m[1]).trim();
    if (text.length >= 3 && text.length <= 160 && !out.includes(text)) {
      out.push(text);
    }
  }
  return out;
}

/**
 * Safely follows up to maxHops HTTP redirects while enforcing strict SSRF
 * validation on EVERY hop before fetching.
 */
async function fetchWithValidatedRedirects(
  startUrl: string,
  maxHops = 3,
): Promise<{ res: Response; finalUrl: string }> {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= maxHops; hop++) {
    const valid = validateExternalHttpUrl(currentUrl);
    if (!valid) {
      throw new Error('Redirect target blocked by network safety rules.');
    }
    const res = await fetchWithRetry(
      valid,
      {
        headers: {
          'User-Agent': 'JARVIS-Global-Search/1.0 (+reader)',
          Accept: 'text/html, text/plain, application/xhtml+xml',
        },
        redirect: 'manual',
      },
      { timeoutMs: 8500, retries: hop === 0 ? 1 : 0 },
    );
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error(`Redirect (HTTP ${res.status}) missing location header.`);
      if (hop === maxHops) throw new Error('Too many redirects while fetching webpage.');
      currentUrl = new URL(loc, valid).toString();
      continue;
    }
    return { res, finalUrl: valid };
  }
  throw new Error('Too many redirects while fetching webpage.');
}

/**
 * Safely fetches and extracts readable text + headings from a public webpage URL.
 * Rejects private/loopback/IPv6-mapped hosts on initial URL and every redirect hop,
 * strips scripts/styles, and applies prompt-injection detection via `guardUntrustedData`.
 */
export async function readWebpageSafely(rawUrl: string, _scopeKey?: string): Promise<WebpageReadResult> {
  const accessedAt = new Date().toISOString();
  const validUrl = validateExternalHttpUrl(rawUrl);
  if (!validUrl) {
    return {
      ok: false,
      url: rawUrl,
      domain: 'invalid',
      title: 'Blocked URL',
      author: null,
      publishedAt: null,
      accessedAt,
      excerpt: '',
      content: '',
      headings: [],
      wordCount: 0,
      truncated: false,
      injectionDetected: false,
      injectionSignals: [],
      credibility: 'general_web',
      evidenceTier: 'unverified',
      error: 'Only public http:// and https:// URLs are allowed. Local or private addresses are blocked.',
    };
  }

  const cached = pageCache.get(validUrl);
  if (cached) return cached;

  const domain = extractDomain(validUrl);
  const credibility = classifyDomainCredibility(validUrl);

  // Official MediaWiki API for Wikipedia articles (clean prose, zero navigation boilerplate)
  try {
    const parsedUrl = new URL(validUrl);
    const wikiHost = parsedUrl.hostname.toLowerCase();
    if (wikiHost.endsWith('.wikipedia.org') && parsedUrl.pathname.startsWith('/wiki/')) {
      const rawTitle = decodeURIComponent(parsedUrl.pathname.slice('/wiki/'.length)).replace(/_/g, ' ').trim();
      if (rawTitle && !rawTitle.includes(':')) {
        const apiUrl = `https://${wikiHost}/w/api.php?action=query&prop=extracts|info&explaintext=1&exsectionformat=plain&redirects=1&inprop=url&titles=${encodeURIComponent(rawTitle)}&format=json`;
        const wpRes = await fetchWithRetry(
          apiUrl,
          { headers: { 'User-Agent': 'JARVIS-Global-Search/1.0 (+reader)' } },
          { timeoutMs: 7500, retries: 1 },
        );
        if (wpRes.ok) {
          const wpData = (await wpRes.json()) as {
            query?: {
              pages?: Record<
                string,
                { title?: string; extract?: string; fullurl?: string; missing?: string; touched?: string }
              >;
            };
          };
          const page = Object.values(wpData.query?.pages ?? {})[0];
          if (page && page.extract && page.extract.trim().length > 60 && page.missing === undefined) {
            const maxChars = 14_000;
            const cleaned = page.extract.replace(/\n{3,}/g, '\n\n').trim();
            const finalContent = cleaned.slice(0, maxChars);
            const finalUrl = validateExternalHttpUrl(page.fullurl || validUrl) || validUrl;
            const guard = guardUntrustedData({ source: 'webpage', content: finalContent });
            const payload: WebpageReadResult = {
              ok: true,
              url: finalUrl,
              domain: extractDomain(finalUrl),
              title: (page.title || rawTitle).slice(0, 220),
              author: 'Wikipedia contributors',
              publishedAt: page.touched || null,
              accessedAt,
              excerpt: finalContent.slice(0, 420),
              content: finalContent,
              headings: [],
              wordCount: finalContent.split(/\s+/).length,
              truncated: cleaned.length > maxChars,
              injectionDetected: guard.injectionDetected,
              injectionSignals: guard.signals,
              credibility: 'encyclopedic',
              evidenceTier: 'verified_source',
            };
            pageCache.set(validUrl, payload);
            return payload;
          }
        }
      }
    }
  } catch {
    // Fall back to standard HTML reader below
  }

  try {
    const { res: finalRes, finalUrl } = await fetchWithValidatedRedirects(validUrl, 3);

    if (!finalRes.ok) {
      throw new Error(`HTTP ${finalRes.status} — page could not be retrieved directly.`);
    }

    const contentType = (finalRes.headers.get('content-type') || '').toLowerCase();
    if (
      contentType &&
      !contentType.includes('text/html') &&
      !contentType.includes('text/plain') &&
      !contentType.includes('application/xhtml')
    ) {
      throw new Error(`Unsupported content type (${contentType.split(';')[0]}). Open the original link instead.`);
    }

    const { text: rawBody, truncated: bodyTruncated } = await readResponseTextCapped(finalRes, 500_000);
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(rawBody);
    const title =
      extractMeta(rawBody, 'og:title') ||
      (titleMatch?.[1] ? stripTagsSingleLine(titleMatch[1]) : '') ||
      extractDomain(finalUrl);
    const author =
      extractMeta(rawBody, 'author') ||
      extractMeta(rawBody, 'article:author') ||
      null;
    const publishedAt =
      extractMeta(rawBody, 'article:published_time') ||
      extractMeta(rawBody, 'datePublished') ||
      extractMeta(rawBody, 'pubdate') ||
      null;

    // Focus on <article> or <main> when available
    const articleMatch = /<article[^>]*>([\s\S]*?)<\/article>/i.exec(rawBody);
    const mainMatch = /<main[^>]*>([\s\S]*?)<\/main>/i.exec(rawBody);
    const bodySegment = articleMatch?.[1] || mainMatch?.[1] || rawBody;
    const headings = contentType.includes('text/plain') ? [] : extractHeadings(bodySegment);
    const cleaned = contentType.includes('text/plain') ? rawBody.trim() : stripHtmlToText(bodySegment);

    const maxChars = 14_000;
    const finalContent = cleaned.slice(0, maxChars);
    const wordCount = finalContent ? finalContent.split(/\s+/).length : 0;
    const guard = guardUntrustedData({ source: 'webpage', content: finalContent });

    const payload: WebpageReadResult = {
      ok: finalContent.length > 0,
      url: finalUrl,
      domain: extractDomain(finalUrl),
      title: title.slice(0, 220),
      author,
      publishedAt,
      accessedAt,
      excerpt: finalContent.slice(0, 420),
      content: finalContent,
      headings,
      wordCount,
      truncated: bodyTruncated || cleaned.length > maxChars,
      injectionDetected: guard.injectionDetected,
      injectionSignals: guard.signals,
      credibility: classifyDomainCredibility(finalUrl),
      evidenceTier: 'verified_source',
    };
    pageCache.set(validUrl, payload);
    return payload;
  } catch (err) {
    return {
      ok: false,
      url: validUrl,
      domain,
      title: domain,
      author: null,
      publishedAt: null,
      accessedAt,
      excerpt: '',
      content: '',
      headings: [],
      wordCount: 0,
      truncated: false,
      injectionDetected: false,
      injectionSignals: [],
      credibility,
      evidenceTier: 'unverified',
      error: err instanceof Error ? err.message : 'Unable to fetch webpage.',
    };
  }
}
