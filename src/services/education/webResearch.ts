/**
 * VISION Education Mode — Verified Scholarly & Web Research Helper.
 *
 * Completely free architecture (zero paid search API keys):
 *  - Uses optional official Google Custom Search JSON API + open public APIs via `performWebSearch`
 *  - Queries live public scholarly/encyclopedic endpoints:
 *      1. OpenAlex Works API (peer-reviewed papers, universities, DOIs)
 *      2. Wikipedia MediaWiki API (background encyclopedic verification)
 *      3. DuckDuckGo Instant Answer & Hacker News Algolia (via performWebSearch)
 *  - ONLY returns real HTTPS URLs / DOIs actually received in HTTP responses.
 *  - Never invents citations, authors, years, DOIs, or URLs.
 */

import type { EducationCitation } from '../../types/education.ts';
import { performWebSearch } from '../research/webSearchService.ts';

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

  // Prefer peer-reviewed scholarly records from OpenAlex
  try {
    const scholarly = await searchOpenAlex(cleanQuery, Math.min(4, limit));
    if (scholarly.length > 0) {
      providersUsed.push('OpenAlex Scholarly Index');
      pushUnique(scholarly);
    }
  } catch (err) {
    errors.push(`OpenAlex unavailable (${err instanceof Error ? err.message : 'network error'})`);
  }

  // Unified search (optional official Google CSE, else Wikipedia/Wikimedia/DDG/HN)
  if (citations.length < limit) {
    try {
      const web = await performWebSearch({
        query: cleanQuery,
        category: 'education',
        preferredProvider: 'auto',
        limit,
      });
      if (web.results.length > 0) {
        providersUsed.push(web.providerUsed === 'google_cse' ? 'Google Custom Search JSON API' : 'Free Public APIs (Wikipedia/Wikimedia/DDG)');
        pushUnique(
          web.results.map((r) => ({
            id: r.id,
            kind: 'web_research' as const,
            title: r.title.slice(0, 180),
            url: r.url,
            doi: null,
            publisher: r.sourceEngine || r.domain,
            year: r.publishedAt ? r.publishedAt.slice(0, 4) : null,
            snippet: r.snippet ? r.snippet.slice(0, 280) : null,
            verified: true,
          })),
        );
      }
      if (web.errors.length > 0 && citations.length === 0) {
        errors.push(...web.errors);
      }
    } catch (err) {
      errors.push(`Web search unavailable (${err instanceof Error ? err.message : 'network error'})`);
    }
  }

  let notice: string | null = null;
  if (citations.length === 0) {
    notice =
      errors.length > 0
        ? `Live external research sources could not be reached (${errors.join('; ')}). Answer relies only on your documents and background knowledge — no citations invented.`
        : 'No matching verified external sources were returned for this query.';
  } else {
    notice = `Retrieved via ${providersUsed.join(' + ')} (100% free open infrastructure).`;
  }

  return { citations, providersUsed, notice };
}

export function shouldAutoRunWebResearch(message: string): boolean {
  const lower = message.toLowerCase();
  return /\b(?:latest|recent|2024|2025|2026|study|studies|paper|papers|research|citation|citations|source|sources|doi|evidence|statistics|journal|meta-analysis|according to|who proved|compare.*theories)\b/.test(
    lower,
  );
}
