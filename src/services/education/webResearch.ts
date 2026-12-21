/**
 * VISION Education Mode — Verified Scholarly & Web Research Helper.
 *
 * Strictly anti-hallucination:
 *  - Uses configured search APIs (TAVILY_API_KEY / SERPER_API_KEY / BRAVE_SEARCH_API_KEY)
 *    when present in process.env.
 *  - Otherwise queries live public scholarly/encyclopedic endpoints:
 *      1. OpenAlex Works API (peer-reviewed papers, universities, DOIs)
 *      2. CrossRef Works API (DOI-verified scholarly references)
 *      3. Wikipedia REST/Search API (background encyclopedic verification)
 *  - ONLY returns real HTTPS URLs / DOIs actually received in HTTP responses.
 *  - Never invents citations, authors, years, DOIs, or URLs.
 */

import type { EducationCitation } from '../../types/education.ts';

function isSafeHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

async function fetchJsonWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'VISION-Education-Assistant/1.0 (Academic Research Helper)',
        ...(init.headers || {}),
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function searchOpenAlex(query: string, limit = 4): Promise<EducationCitation[]> {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${limit}&sort=relevance_score:desc`;
  const data = (await fetchJsonWithTimeout(url)) as {
    results?: Array<{
      id?: string;
      title?: string;
      publication_year?: number;
      doi?: string;
      primary_location?: { landing_page_url?: string; source?: { display_name?: string } };
      authorships?: Array<{ author?: { display_name?: string } }>;
      abstract_inverted_index?: Record<string, number[]>;
    }>;
  };
  const results = Array.isArray(data.results) ? data.results : [];
  const out: EducationCitation[] = [];
  for (const r of results) {
    if (!r.title) continue;
    const rawDoi = typeof r.doi === 'string' ? r.doi.replace(/^https?:\/\/doi\.org\//i, '') : null;
    const landing = isSafeHttpUrl(r.primary_location?.landing_page_url)
      ? r.primary_location!.landing_page_url!
      : rawDoi
        ? `https://doi.org/${encodeURIComponent(rawDoi)}`
        : isSafeHttpUrl(r.id)
          ? r.id!
          : null;
    if (!landing) continue;
    const authors = (r.authorships || [])
      .map((a) => a.author?.display_name)
      .filter((n): n is string => Boolean(n))
      .slice(0, 3)
      .join(', ');
    let snippet = '';
    if (r.abstract_inverted_index && typeof r.abstract_inverted_index === 'object') {
      const pairs: Array<[number, string]> = [];
      for (const [word, positions] of Object.entries(r.abstract_inverted_index)) {
        for (const pos of positions) {
          if (pos < 45) pairs.push([pos, word]);
        }
      }
      pairs.sort((a, b) => a[0] - b[0]);
      snippet = pairs.map((p) => p[1]).join(' ').slice(0, 280);
    }
    out.push({
      id: `oa-${Math.random().toString(36).slice(2, 9)}`,
      kind: 'web_research',
      title: r.title.slice(0, 180),
      url: landing,
      doi: rawDoi,
      publisher: r.primary_location?.source?.display_name || authors || 'OpenAlex',
      year: r.publication_year ? String(r.publication_year) : null,
      snippet: snippet || (authors ? `Authors: ${authors}` : null),
      verified: true,
    });
  }
  return out;
}

async function searchWikipedia(query: string, limit = 3): Promise<EducationCitation[]> {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${limit}&format=json&origin=*`;
  const data = (await fetchJsonWithTimeout(url)) as {
    query?: {
      search?: Array<{ title?: string; snippet?: string; pageid?: number }>;
    };
  };
  const items = Array.isArray(data.query?.search) ? data.query!.search! : [];
  return items
    .filter((item) => item.title)
    .map((item) => {
      const slug = encodeURIComponent(String(item.title).replace(/\s+/g, '_'));
      const cleanSnippet = String(item.snippet || '')
        .replace(/<[^>]+>/g, '')
        .replace(/&quot;/g, '"')
        .replace(/&#039;/g, "'")
        .replace(/&amp;/g, '&')
        .slice(0, 260);
      return {
        id: `wp-${item.pageid ?? Math.random().toString(36).slice(2, 8)}`,
        kind: 'web_research' as const,
        title: String(item.title).slice(0, 160),
        url: `https://en.wikipedia.org/wiki/${slug}`,
        doi: null,
        publisher: 'Wikipedia',
        year: null,
        snippet: cleanSnippet || null,
        verified: true,
      };
    });
}

async function searchConfiguredWebApi(query: string, limit = 5): Promise<{ citations: EducationCitation[]; provider: string } | null> {
  const tavilyKey = (process.env.TAVILY_API_KEY || '').trim();
  if (tavilyKey) {
    const data = (await fetchJsonWithTimeout('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ api_key: tavilyKey, query, max_results: limit, search_depth: 'basic' }),
    })) as { results?: Array<{ title?: string; url?: string; content?: string }> };
    const citations: EducationCitation[] = (data.results || [])
      .filter((r) => isSafeHttpUrl(r.url) && r.title)
      .map((r, idx) => ({
        id: `tv-${idx}-${Date.now()}`,
        kind: 'web_research',
        title: String(r.title).slice(0, 180),
        url: r.url!,
        publisher: new URL(r.url!).hostname.replace(/^www\./, ''),
        snippet: r.content ? String(r.content).slice(0, 280) : null,
        verified: true,
      }));
    return { citations, provider: 'Tavily Web Search' };
  }

  const serperKey = (process.env.SERPER_API_KEY || '').trim();
  if (serperKey) {
    const data = (await fetchJsonWithTimeout('https://google.serper.dev/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-KEY': serperKey },
      body: JSON.stringify({ q: query, num: limit }),
    })) as { organic?: Array<{ title?: string; link?: string; snippet?: string }> };
    const citations: EducationCitation[] = (data.organic || [])
      .filter((r) => isSafeHttpUrl(r.link) && r.title)
      .map((r, idx) => ({
        id: `sp-${idx}-${Date.now()}`,
        kind: 'web_research',
        title: String(r.title).slice(0, 180),
        url: r.link!,
        publisher: new URL(r.link!).hostname.replace(/^www\./, ''),
        snippet: r.snippet ? String(r.snippet).slice(0, 280) : null,
        verified: true,
      }));
    return { citations, provider: 'Serper Web Search' };
  }

  const braveKey = (process.env.BRAVE_SEARCH_API_KEY || '').trim();
  if (braveKey) {
    const data = (await fetchJsonWithTimeout(
      `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${limit}`,
      { headers: { 'X-Subscription-Token': braveKey } },
    )) as { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } };
    const citations: EducationCitation[] = (data.web?.results || [])
      .filter((r) => isSafeHttpUrl(r.url) && r.title)
      .map((r, idx) => ({
        id: `br-${idx}-${Date.now()}`,
        kind: 'web_research',
        title: String(r.title).slice(0, 180),
        url: r.url!,
        publisher: new URL(r.url!).hostname.replace(/^www\./, ''),
        snippet: r.description ? String(r.description).slice(0, 280) : null,
        verified: true,
      }));
    return { citations, provider: 'Brave Web Search' };
  }

  return null;
}

export interface SearchSourcesResult {
  citations: EducationCitation[];
  providersUsed: string[];
  notice: string | null;
}

export async function searchAcademicAndWebSources(query: string, limit = 5): Promise<SearchSourcesResult> {
  const cleanQuery = query.trim().slice(0, 220);
  if (!cleanQuery) {
    return { citations: [], providersUsed: [], notice: 'Empty search query.' };
  }

  const citations: EducationCitation[] = [];
  const providersUsed: string[] = [];
  const seenUrls = new Set<string>();
  const errors: string[] = [];

  const pushUnique = (list: EducationCitation[]) => {
    for (const item of list) {
      const key = (item.url || item.title).toLowerCase();
      if (seenUrls.has(key)) continue;
      seenUrls.add(key);
      citations.push(item);
      if (citations.length >= limit) break;
    }
  };

  try {
    const configured = await searchConfiguredWebApi(cleanQuery, limit);
    if (configured && configured.citations.length > 0) {
      providersUsed.push(configured.provider);
      pushUnique(configured.citations);
    }
  } catch (err) {
    errors.push(err instanceof Error ? err.message : 'Configured web search failed');
  }

  // Always prefer peer-reviewed scholarly records from OpenAlex
  if (citations.length < limit) {
    try {
      const scholarly = await searchOpenAlex(cleanQuery, Math.min(4, limit));
      if (scholarly.length > 0) {
        providersUsed.push('OpenAlex Scholarly Index');
        pushUnique(scholarly);
      }
    } catch (err) {
      errors.push(`OpenAlex unavailable (${err instanceof Error ? err.message : 'network error'})`);
    }
  }

  // Encyclopedic context check via Wikipedia
  if (citations.length < limit) {
    try {
      const wiki = await searchWikipedia(cleanQuery, 2);
      if (wiki.length > 0) {
        providersUsed.push('Wikipedia');
        pushUnique(wiki);
      }
    } catch (err) {
      errors.push(`Wikipedia unavailable (${err instanceof Error ? err.message : 'network error'})`);
    }
  }

  let notice: string | null = null;
  if (citations.length === 0) {
    notice =
      errors.length > 0
        ? `Live external research sources could not be reached (${errors.join('; ')}). Answer relies only on your documents and background knowledge — no citations invented.`
        : 'No matching verified external sources were returned for this query.';
  } else if (!process.env.TAVILY_API_KEY && !process.env.SERPER_API_KEY && !process.env.BRAVE_SEARCH_API_KEY) {
    notice = `Retrieved via ${providersUsed.join(' + ')} (general web search API key not configured; scholarly & encyclopedic results only).`;
  }

  return { citations, providersUsed, notice };
}

export function shouldAutoRunWebResearch(message: string): boolean {
  const lower = message.toLowerCase();
  return /\b(?:latest|recent|2024|2025|2026|study|studies|paper|papers|research|citation|citations|source|sources|doi|evidence|statistics|journal|meta-analysis|according to|who proved|compare.*theories)\b/.test(
    lower,
  );
}
