/**
 * Live Intelligence News Feed (RSS/Atom Proxy).
 *
 * Fetches real headlines from a strict allowlist of public RSS/Atom feeds with
 * short timeouts, in-memory TTL caching, and safe XML entity decoding.
 * Never fabricates articles — returns transparent errors when a source is unreachable.
 */

export type NewsTopic = 'all' | 'ai' | 'tech' | 'science' | 'world';

export interface NewsArticleItem {
  id: string;
  title: string;
  summary: string;
  link: string;
  source: string;
  topic: Exclude<NewsTopic, 'all'>;
  publishedAt: string | null;
}

export interface NewsFeedResponse {
  ok: boolean;
  topic: NewsTopic;
  items: NewsArticleItem[];
  sourcesChecked: string[];
  errors: string[];
  cached: boolean;
  updatedAtIso: string;
}

interface FeedSource {
  name: string;
  url: string;
  topic: Exclude<NewsTopic, 'all'>;
}

const FEED_SOURCES: FeedSource[] = [
  { name: 'Hacker News', url: 'https://hnrss.org/frontpage?count=10', topic: 'tech' },
  { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/technology-lab', topic: 'tech' },
  { name: 'The Verge AI', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', topic: 'ai' },
  { name: 'MIT News AI', url: 'https://news.mit.edu/rss/topic/artificial-intelligence2', topic: 'ai' },
  { name: 'ScienceDaily', url: 'https://www.sciencedaily.com/rss/top/science.xml', topic: 'science' },
  { name: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', topic: 'world' },
];

const CACHE_TTL_MS = 10 * 60 * 1000;
const feedCache = new Map<string, { at: number; data: NewsFeedResponse }>();

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code >= 32 && code <= 126 ? String.fromCharCode(code) : ' ';
    })
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeHttpUrl(raw: string): string | null {
  const clean = raw.trim();
  if (!clean) return null;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = re.exec(block);
  return match ? decodeXmlEntities(match[1]) : '';
}

function extractAtomLink(block: string): string {
  const hrefMatch = /<link[^>]+href=["']([^"']+)["'][^>]*>/i.exec(block);
  if (hrefMatch?.[1]) return hrefMatch[1];
  return extractTag(block, 'link');
}

export function parseRssOrAtomXml(
  xml: string,
  source: string,
  topic: Exclude<NewsTopic, 'all'>,
  limit = 6,
): NewsArticleItem[] {
  const items: NewsArticleItem[] = [];
  if (!xml || xml.length < 30) return items;

  const entryBlocks: string[] = [];
  const itemRe = /<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRe.exec(xml)) !== null && entryBlocks.length < limit) {
    entryBlocks.push(match[2]);
  }

  for (let i = 0; i < entryBlocks.length; i++) {
    const block = entryBlocks[i];
    const title = extractTag(block, 'title').slice(0, 180);
    const rawLink = extractAtomLink(block);
    const link = sanitizeHttpUrl(rawLink);
    if (!title || !link) continue;

    const rawSummary =
      extractTag(block, 'description') ||
      extractTag(block, 'summary') ||
      extractTag(block, 'content');
    const summary = rawSummary.slice(0, 220);

    const dateRaw =
      extractTag(block, 'pubDate') ||
      extractTag(block, 'updated') ||
      extractTag(block, 'published');
    const parsedDate = dateRaw ? Date.parse(dateRaw) : Number.NaN;
    const publishedAt = Number.isFinite(parsedDate) ? new Date(parsedDate).toISOString() : null;

    items.push({
      id: `${topic}-${source.toLowerCase().replace(/\s+/g, '-')}-${i}-${title.slice(0, 16).replace(/[^a-z0-9]/gi, '')}`,
      title,
      summary,
      link,
      source,
      topic,
      publishedAt,
    });
  }

  return items;
}

export async function fetchNewsHeadlines(
  topicRaw: string = 'all',
  forceRefresh = false,
): Promise<NewsFeedResponse> {
  const validTopics = new Set<NewsTopic>(['all', 'ai', 'tech', 'science', 'world']);
  const topic: NewsTopic = validTopics.has(topicRaw as NewsTopic) ? (topicRaw as NewsTopic) : 'all';

  if (!forceRefresh) {
    const hit = feedCache.get(topic);
    if (hit && Date.now() - hit.at < CACHE_TTL_MS) {
      return { ...hit.data, cached: true };
    }
  }

  const targets =
    topic === 'all' ? FEED_SOURCES : FEED_SOURCES.filter((f) => f.topic === topic);

  const errors: string[] = [];
  const allItems: NewsArticleItem[] = [];

  await Promise.all(
    targets.map(async (src) => {
      try {
        const res = await fetch(src.url, {
          headers: {
            'User-Agent': 'VISION-Desktop-Assistant/1.0 (+news-reader)',
            Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
          },
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) {
          errors.push(`${src.name}: HTTP ${res.status}`);
          return;
        }
        const xml = await res.text();
        const parsed = parseRssOrAtomXml(xml, src.name, src.topic, topic === 'all' ? 4 : 8);
        allItems.push(...parsed);
      } catch (err) {
        errors.push(`${src.name}: ${err instanceof Error ? err.message : 'unreachable'}`);
      }
    }),
  );

  // Deduplicate by title and sort newest-first
  const seen = new Set<string>();
  const deduped = allItems.filter((item) => {
    const key = item.title.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  deduped.sort((a, b) => {
    const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    return tb - ta;
  });

  const payload: NewsFeedResponse = {
    ok: deduped.length > 0 || errors.length === 0,
    topic,
    items: deduped.slice(0, 18),
    sourcesChecked: targets.map((t) => t.name),
    errors,
    cached: false,
    updatedAtIso: new Date().toISOString(),
  };

  if (deduped.length > 0) {
    feedCache.set(topic, { at: Date.now(), data: payload });
  }
  return payload;
}
