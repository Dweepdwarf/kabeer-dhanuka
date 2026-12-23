/**
 * VISION Live Web Search Service.
 *
 * Pluggable backend search architecture:
 *   1. Brave Search API (when BRAVE_SEARCH_API_KEY configured)
 *   2. Tavily API (when TAVILY_API_KEY configured)
 *   3. Exa Search API (when EXA_API_KEY configured)
 *   4. Serper Google SERP API (when SERPER_API_KEY configured)
 *   5. Zero-key live public search (Wikipedia REST + DuckDuckGo Instant Answer + OpenAlex/StackExchange)
 *
 * Security:
 *   - All API keys stay strictly server-side.
 *   - Never scrapes search-result HTML pages.
 *   - Page reading validates URLs against SSRF rules, strips scripts/styles, and wraps output
 *     with `guardUntrustedData` to prevent embedded prompt injection.
 */

import { guardUntrustedData } from '../pcControl/policyEngine.ts';
import type {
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

export interface SearchProviderKeys {
  brave?: string | null;
  tavily?: string | null;
  exa?: string | null;
  serper?: string | null;
}

const searchCache = new TtlCache<WebSearchResponse>(5 * 60 * 1000, 100);
const pageCache = new TtlCache<WebpageReadResult>(10 * 60 * 1000, 60);

const CATEGORY_HINTS: Record<SearchCategory, string> = {
  general: '',
  technology: 'technology',
  science: 'science research',
  education: 'education guide',
  psychology: 'psychology research',
  world_affairs: 'world news analysis',
  business: 'business economics',
  health: 'medical health evidence',
  software_ai: 'software AI engineering',
  current_events: 'latest news',
  tutorials: 'documentation tutorial',
};

function makeId(provider: string, idx: number, url: string): string {
  const hash = url.replace(/[^a-z0-9]/gi, '').slice(-16) || String(idx);
  return `web-${provider}-${idx}-${hash}`;
}

function buildEffectiveQuery(query: string, category: SearchCategory): string {
  const clean = query.trim();
  const hint = CATEGORY_HINTS[category];
  if (!hint || category === 'general') return clean;
  if (clean.toLowerCase().includes(hint.split(' ')[0])) return clean;
  return `${clean} ${hint}`;
}

async function searchBrave(
  query: string,
  category: SearchCategory,
  apiKey: string,
  limit: number,
): Promise<WebSearchResult[]> {
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(buildEffectiveQuery(query, category))}&count=${Math.min(limit, 12)}`;
  const res = await fetchWithRetry(url, {
    headers: {
      Accept: 'application/json',
      'X-Subscription-Token': apiKey,
    },
  });
  if (!res.ok) throw new Error(`Brave Search HTTP ${res.status}`);
  const data = (await res.json()) as {
    web?: { results?: Array<{ title?: string; url?: string; description?: string; page_age?: string }> };
  };
  const accessedAt = new Date().toISOString();
  const out: WebSearchResult[] = [];
  for (const item of data.web?.results ?? []) {
    const validUrl = item.url ? validateExternalHttpUrl(item.url) : null;
    if (!validUrl || !item.title) continue;
    out.push({
      id: makeId('brave', out.length, validUrl),
      title: stripTagsSingleLine(item.title).slice(0, 200),
      url: validUrl,
      domain: extractDomain(validUrl),
      snippet: stripTagsSingleLine(item.description || '').slice(0, 360),
      publishedAt: item.page_age || null,
      accessedAt,
      provider: 'brave',
      category,
      credibility: classifyDomainCredibility(validUrl),
      evidenceTier: 'search_snippet',
    });
  }
  return out;
}

async function searchTavily(
  query: string,
  category: SearchCategory,
  apiKey: string,
  limit: number,
): Promise<WebSearchResult[]> {
  const res = await fetchWithRetry('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: apiKey,
      query: buildEffectiveQuery(query, category),
      search_depth: 'basic',
      max_results: Math.min(limit, 12),
      include_answer: false,
    }),
  });
  if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
  const data = (await res.json()) as {
    results?: Array<{ title?: string; url?: string; content?: string; published_date?: string }>;
  };
  const accessedAt = new Date().toISOString();
  const out: WebSearchResult[] = [];
  for (const item of data.results ?? []) {
    const validUrl = item.url ? validateExternalHttpUrl(item.url) : null;
    if (!validUrl || !item.title) continue;
    out.push({
      id: makeId('tavily', out.length, validUrl),
      title: stripTagsSingleLine(item.title).slice(0, 200),
      url: validUrl,
      domain: extractDomain(validUrl),
      snippet: stripTagsSingleLine(item.content || '').slice(0, 360),
      publishedAt: item.published_date || null,
      accessedAt,
      provider: 'tavily',
      category,
      credibility: classifyDomainCredibility(validUrl),
      evidenceTier: 'search_snippet',
    });
  }
  return out;
}

async function searchExa(
  query: string,
  category: SearchCategory,
  apiKey: string,
  limit: number,
): Promise<WebSearchResult[]> {
  const res = await fetchWithRetry('https://api.exa.ai/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
    },
    body: JSON.stringify({
      query: buildEffectiveQuery(query, category),
      numResults: Math.min(limit, 12),
      type: 'auto',
      contents: { text: { maxCharacters: 400 } },
    }),
  });
  if (!res.ok) throw new Error(`Exa HTTP ${res.status}`);
  const data = (await res.json()) as {
    results?: Array<{ title?: string; url?: string; text?: string; publishedDate?: string }>;
  };
  const accessedAt = new Date().toISOString();
  const out: WebSearchResult[] = [];
  for (const item of data.results ?? []) {
    const validUrl = item.url ? validateExternalHttpUrl(item.url) : null;
    if (!validUrl || !item.title) continue;
    out.push({
      id: makeId('exa', out.length, validUrl),
      title: stripTagsSingleLine(item.title).slice(0, 200),
      url: validUrl,
      domain: extractDomain(validUrl),
      snippet: stripTagsSingleLine(item.text || '').slice(0, 360),
      publishedAt: item.publishedDate || null,
      accessedAt,
      provider: 'exa',
      category,
      credibility: classifyDomainCredibility(validUrl),
      evidenceTier: 'search_snippet',
    });
  }
  return out;
}

async function searchSerper(
  query: string,
  category: SearchCategory,
  apiKey: string,
  limit: number,
): Promise<WebSearchResult[]> {
  const res = await fetchWithRetry('https://google.serper.dev/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-API-KEY': apiKey,
    },
    body: JSON.stringify({
      q: buildEffectiveQuery(query, category),
      num: Math.min(limit, 12),
    }),
  });
  if (!res.ok) throw new Error(`Serper HTTP ${res.status}`);
  const data = (await res.json()) as {
    organic?: Array<{ title?: string; link?: string; snippet?: string; date?: string }>;
  };
  const accessedAt = new Date().toISOString();
  const out: WebSearchResult[] = [];
  for (const item of data.organic ?? []) {
    const validUrl = item.link ? validateExternalHttpUrl(item.link) : null;
    if (!validUrl || !item.title) continue;
    out.push({
      id: makeId('serper', out.length, validUrl),
      title: stripTagsSingleLine(item.title).slice(0, 200),
      url: validUrl,
      domain: extractDomain(validUrl),
      snippet: stripTagsSingleLine(item.snippet || '').slice(0, 360),
      publishedAt: item.date || null,
      accessedAt,
      provider: 'serper',
      category,
      credibility: classifyDomainCredibility(validUrl),
      evidenceTier: 'search_snippet',
    });
  }
  return out;
}

/**
 * Zero-key live web search powered strictly by official public APIs (no HTML scraping):
 *   - Wikipedia MediaWiki API (encyclopedic overview + primary references)
 *   - DuckDuckGo Instant Answer JSON API (official instant-answer endpoint)
 *   - Hacker News Algolia Search API (tech, AI, tutorials, current events)
 *   - OpenAlex works API (science, psychology, education, health)
 */
async function searchPublicApis(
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
      try {
        const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(qClean)}&srlimit=4&format=json&origin=*`;
        const res = await fetchWithRetry(url, {
          headers: { 'User-Agent': 'VISION-Desktop-Research/1.0 (+public-api)' },
        });
        if (!res.ok) {
          errors.push(`Wikipedia API HTTP ${res.status}`);
          return;
        }
        const data = (await res.json()) as {
          query?: { search?: Array<{ title?: string; pageid?: number; snippet?: string; timestamp?: string }> };
        };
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
            category,
            credibility: 'encyclopedic',
            evidenceTier: 'search_snippet',
          });
        }
      } catch (err) {
        errors.push(`Wikipedia: ${err instanceof Error ? err.message : 'unreachable'}`);
      }
    })(),
  );

  // 2. DuckDuckGo Instant Answer JSON API
  tasks.push(
    (async () => {
      try {
        const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(qClean)}&format=json&no_redirect=1&no_html=1&skip_disambig=1`;
        const res = await fetchWithRetry(url, {
          headers: { 'User-Agent': 'VISION-Desktop-Research/1.0 (+public-api)' },
        });
        if (!res.ok) return;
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
            category,
            credibility: classifyDomainCredibility(valid),
            evidenceTier: 'search_snippet',
          });
        }
      } catch {
        // DDG Instant Answer frequently returns empty bodies for narrow queries
      }
    })(),
  );

  // 3. Hacker News Algolia Search API (best for tech, AI, software, tutorials, current events)
  if (
    category === 'general' ||
    category === 'technology' ||
    category === 'software_ai' ||
    category === 'tutorials' ||
    category === 'current_events' ||
    category === 'business'
  ) {
    tasks.push(
      (async () => {
        try {
          const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(qClean)}&tags=story&hitsPerPage=4`;
          const res = await fetchWithRetry(url, {
            headers: { 'User-Agent': 'VISION-Desktop-Research/1.0 (+public-api)' },
          });
          if (!res.ok) return;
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
              snippet: `Referenced in Hacker News (${hit.points ?? 0} points, ${hit.num_comments ?? 0} comments). Open the original article to verify details.`,
              publishedAt: hit.created_at || null,
              accessedAt,
              provider: 'public',
              category,
              credibility: classifyDomainCredibility(valid),
              evidenceTier: 'search_snippet',
            });
          }
        } catch (err) {
          errors.push(`HN Search: ${err instanceof Error ? err.message : 'unreachable'}`);
        }
      })(),
    );
  }

  // 4. OpenAlex public scholarly index for science, psychology, education, health, world affairs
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
        try {
          const url = `https://api.openalex.org/works?search=${encodeURIComponent(qClean)}&per-page=3&sort=relevance_score:desc&mailto=vision-research@example.com`;
          const res = await fetchWithRetry(url, {
            headers: { 'User-Agent': 'VISION-Desktop-Research/1.0 (mailto:vision-research@example.com)' },
          });
          if (!res.ok) return;
          const data = (await res.json()) as {
            results?: Array<{
              id?: string;
              title?: string;
              publication_date?: string;
              doi?: string;
              cited_by_count?: number;
              primary_location?: { landing_page_url?: string; source?: { display_name?: string } };
              abstract_inverted_index?: Record<string, number[]>;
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
              category,
              credibility: 'primary_academic',
              evidenceTier: 'search_snippet',
            });
          }
        } catch {
          // Non-fatal in general web search
        }
      })(),
    );
  }

  await Promise.all(tasks);

  // Deduplicate by normalized URL
  const seen = new Set<string>();
  const deduped = results.filter((r) => {
    const key = r.url.replace(/\/+$/, '').toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return { results: deduped.slice(0, limit), errors };
}

export async function performWebSearch(options: {
  query: string;
  category?: SearchCategory;
  preferredProvider?: SearchProviderId;
  keys?: SearchProviderKeys;
  limit?: number;
  forceRefresh?: boolean;
}): Promise<WebSearchResponse> {
  const query = (options.query || '').trim();
  const category: SearchCategory = options.category || 'general';
  const preferred: SearchProviderId = options.preferredProvider || 'auto';
  const limit = Math.max(1, Math.min(options.limit ?? 10, 15));
  const accessedAt = new Date().toISOString();

  if (!query) {
    return {
      ok: false,
      query: '',
      category,
      providerUsed: 'public',
      providersTried: [],
      results: [],
      errors: ['Search query is required.'],
      cached: false,
      accessedAt,
    };
  }

  const cacheKey = `${preferred}|${category}|${limit}|${query.toLowerCase()}`;
  if (!options.forceRefresh) {
    const hit = searchCache.get(cacheKey);
    if (hit) return { ...hit, cached: true };
  }

  const keys = options.keys ?? {};
  const available: Array<Exclude<SearchProviderId, 'auto'>> = [];
  if (keys.brave) available.push('brave');
  if (keys.tavily) available.push('tavily');
  if (keys.exa) available.push('exa');
  if (keys.serper) available.push('serper');
  available.push('public');

  const ordered: Array<Exclude<SearchProviderId, 'auto'>> =
    preferred !== 'auto' && available.includes(preferred)
      ? [preferred, ...available.filter((p) => p !== preferred)]
      : available;

  const providersTried: string[] = [];
  const errors: string[] = [];

  for (const provider of ordered) {
    providersTried.push(provider);
    try {
      let results: WebSearchResult[] = [];
      if (provider === 'brave' && keys.brave) {
        results = await searchBrave(query, category, keys.brave, limit);
      } else if (provider === 'tavily' && keys.tavily) {
        results = await searchTavily(query, category, keys.tavily, limit);
      } else if (provider === 'exa' && keys.exa) {
        results = await searchExa(query, category, keys.exa, limit);
      } else if (provider === 'serper' && keys.serper) {
        results = await searchSerper(query, category, keys.serper, limit);
      } else if (provider === 'public') {
        const pub = await searchPublicApis(query, category, limit);
        results = pub.results;
        errors.push(...pub.errors);
      }

      if (results.length > 0) {
        const payload: WebSearchResponse = {
          ok: true,
          query,
          category,
          providerUsed: provider,
          providersTried,
          results,
          errors,
          cached: false,
          accessedAt,
        };
        searchCache.set(cacheKey, payload);
        return payload;
      }
    } catch (err) {
      errors.push(`${provider}: ${err instanceof Error ? err.message : 'failed'}`);
    }
  }

  return {
    ok: false,
    query,
    category,
    providerUsed: 'public',
    providersTried,
    results: [],
    errors: errors.length ? errors : ['No search results returned from reachable providers.'],
    cached: false,
    accessedAt,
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

/**
 * Safely fetches and extracts readable text from a public webpage URL.
 * Rejects private/loopback hosts, non-HTML binaries, and scripts.
 * Runs prompt-injection detection via `guardUntrustedData`.
 */
export async function readWebpageSafely(rawUrl: string): Promise<WebpageReadResult> {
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

  try {
    const res = await fetchWithRetry(
      validUrl,
      {
        headers: {
          'User-Agent': 'VISION-Desktop-Research/1.0 (+reader)',
          Accept: 'text/html, text/plain, application/xhtml+xml',
        },
        redirect: 'manual',
      },
      { timeoutMs: 8500, retries: 1 },
    );

    // Follow at most 1 validated redirect so redirects cannot bypass SSRF checks
    let finalRes = res;
    let finalUrl = validUrl;
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) throw new Error(`Redirect (HTTP ${res.status}) missing location header.`);
      const nextUrl = validateExternalHttpUrl(new URL(loc, validUrl).toString());
      if (!nextUrl) throw new Error('Redirect target blocked by network safety rules.');
      finalUrl = nextUrl;
      finalRes = await fetchWithRetry(
        nextUrl,
        {
          headers: {
            'User-Agent': 'VISION-Desktop-Research/1.0 (+reader)',
            Accept: 'text/html, text/plain, application/xhtml+xml',
          },
          redirect: 'manual',
        },
        { timeoutMs: 8000, retries: 0 },
      );
    }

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
      domain;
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
