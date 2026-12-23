/**
 * VISION Live News Intelligence Service.
 *
 * Fetches real headlines exclusively from allowlisted public RSS/Atom feeds
 * (BBC World, The Hindu, Times of India, Assam Tribune / Google News RSS for
 * Assam & Northeast India, Tech/AI, Science, Education, Psychology, Economics,
 * and custom user topics).
 *
 * Features:
 * - Groups duplicate coverage of the same event via token-overlap clustering.
 * - Classifies reports honestly as breaking / developing / opinion / confirmed.
 * - Extracts optional media thumbnail URLs safely (http/https only).
 * - Never fabricates headlines, publishers, or dates.
 */

import type {
  NewsCategory,
  NewsIntelItem,
  NewsIntelResponse,
  ReportClassification,
} from './researchTypes.ts';
import {
  classifyDomainCredibility,
  fetchWithRetry,
  stripTagsSingleLine,
  TtlCache,
  validateExternalHttpUrl,
} from './security.ts';

interface NewsSourceSpec {
  name: string;
  url: string;
  category: Exclude<NewsCategory, 'custom'>;
}

const NEWS_SOURCES: NewsSourceSpec[] = [
  // Breaking & World
  { name: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', category: 'world' },
  { name: 'Al Jazeera', url: 'https://www.aljazeera.com/xml/rss/all.xml', category: 'breaking' },
  { name: 'NPR World', url: 'https://feeds.npr.org/1004/rss.xml', category: 'world' },
  // India
  { name: 'The Hindu National', url: 'https://www.thehindu.com/news/national/feeder/default.rss', category: 'india' },
  { name: 'Times of India', url: 'https://timesofindia.indiatimes.com/rssfeedstopstories.cms', category: 'india' },
  { name: 'Indian Express', url: 'https://indianexpress.com/feed/', category: 'india' },
  // Assam & Northeast India
  {
    name: 'Google News — Assam & Northeast',
    url: 'https://news.google.com/rss/search?q=Assam+OR+%22Northeast+India%22+OR+Guwahati&hl=en-IN&gl=IN&ceid=IN:en',
    category: 'assam',
  },
  {
    name: 'The Hindu — Assam',
    url: 'https://news.google.com/rss/search?q=site:thehindu.com+Assam&hl=en-IN&gl=IN&ceid=IN:en',
    category: 'assam',
  },
  // AI & Technology
  { name: 'The Verge AI', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', category: 'ai_tech' },
  { name: 'MIT News AI', url: 'https://news.mit.edu/rss/topic/artificial-intelligence2', category: 'ai_tech' },
  { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/technology-lab', category: 'ai_tech' },
  { name: 'Hacker News', url: 'https://hnrss.org/frontpage?count=10', category: 'ai_tech' },
  // Science
  { name: 'ScienceDaily', url: 'https://www.sciencedaily.com/rss/top/science.xml', category: 'science' },
  { name: 'Phys.org', url: 'https://phys.org/rss-feed/', category: 'science' },
  // Education
  {
    name: 'Google News — Education',
    url: 'https://news.google.com/rss/search?q=education+university+policy+India+OR+global&hl=en-IN&gl=IN&ceid=IN:en',
    category: 'education',
  },
  // Psychology
  {
    name: 'ScienceDaily — Psychology',
    url: 'https://www.sciencedaily.com/rss/mind_brain/psychology.xml',
    category: 'psychology',
  },
  // Economics
  { name: 'BBC Business', url: 'https://feeds.bbci.co.uk/news/business/rss.xml', category: 'economics' },
  {
    name: 'The Hindu Business',
    url: 'https://www.thehindu.com/business/Economy/feeder/default.rss',
    category: 'economics',
  },
];

const newsCache = new TtlCache<NewsIntelResponse>(8 * 60 * 1000, 60);

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'from', 'this', 'have', 'been', 'will', 'what', 'when',
  'your', 'into', 'over', 'more', 'than', 'says', 'said', 'after', 'amid', 'about', 'how', 'why',
  'who', 'are', 'was', 'were', 'not', 'but', 'has', 'had', 'new', 'news', 'latest', 'india',
]);

function titleTokens(title: string): Set<string> {
  const clean = title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP_WORDS.has(t));
  return new Set(clean);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersect = 0;
  for (const tok of a) {
    if (b.has(tok)) intersect++;
  }
  const union = a.size + b.size - intersect;
  return union === 0 ? 0 : intersect / union;
}

function extractTagRaw(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m = re.exec(block);
  return m ? stripTagsSingleLine(m[1]) : '';
}

function extractLink(block: string): string {
  const href = /<link[^>]+href=["']([^"']+)["'][^>]*>/i.exec(block);
  if (href?.[1]) return href[1];
  return extractTagRaw(block, 'link');
}

function extractImageUrl(block: string): string | null {
  const media =
    /<media:(?:thumbnail|content)[^>]+url=["']([^"']+)["']/i.exec(block) ||
    /<enclosure[^>]+type=["']image\/[^"']+["'][^>]+url=["']([^"']+)["']/i.exec(block) ||
    /<img[^>]+src=["']([^"']+)["']/i.exec(block);
  if (!media?.[1]) return null;
  return validateExternalHttpUrl(media[1]);
}

export function classifyReportType(
  title: string,
  summary: string,
  publishedAt: string | null,
  clusterSize: number,
): ReportClassification {
  const text = `${title} ${summary}`.toLowerCase();
  if (/\b(opinion|editorial|commentary|op-ed|column|perspective|analysis:|review:)\b/.test(text)) {
    return 'opinion';
  }
  const ageHours = publishedAt ? (Date.now() - Date.parse(publishedAt)) / 3_600_000 : Number.POSITIVE_INFINITY;
  if (/\b(breaking|just in|live updates?|urgent|earthquake|flash)\b/.test(text) || ageHours <= 3) {
    return 'breaking';
  }
  if (/\b(developing|live|updates?|reports? suggest|allegedly|unconfirmed)\b/.test(text)) {
    return 'developing';
  }
  if (clusterSize >= 2 || ageHours <= 48) {
    return 'confirmed';
  }
  return 'developing';
}

export function parseNewsRssXml(
  xml: string,
  defaultPublisher: string,
  category: NewsCategory,
  limit = 10,
): NewsIntelItem[] {
  if (!xml || xml.length < 30) return [];
  const accessedAt = new Date().toISOString();
  const blocks: string[] = [];
  const re = /<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null && blocks.length < limit) {
    blocks.push(m[2]);
  }

  const out: NewsIntelItem[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    let title = extractTagRaw(b, 'title').slice(0, 220);
    const link = validateExternalHttpUrl(extractLink(b));
    if (!title || !link) continue;

    // Extract publisher tag if Google News RSS provides <source>
    const sourceTag = extractTagRaw(b, 'source');
    let publisher = sourceTag || defaultPublisher;
    if (sourceTag && title.endsWith(` - ${sourceTag}`)) {
      title = title.slice(0, -(` - ${sourceTag}`).length).trim();
    }

    const summaryRaw =
      extractTagRaw(b, 'description') ||
      extractTagRaw(b, 'summary') ||
      extractTagRaw(b, 'content');
    // Avoid Google News redundant title-only descriptions
    const summary =
      summaryRaw && summaryRaw.toLowerCase() !== title.toLowerCase()
        ? summaryRaw.slice(0, 280)
        : '';

    const dateRaw =
      extractTagRaw(b, 'pubDate') ||
      extractTagRaw(b, 'published') ||
      extractTagRaw(b, 'updated');
    const parsedDate = dateRaw ? Date.parse(dateRaw) : Number.NaN;
    const publishedAt = Number.isFinite(parsedDate) ? new Date(parsedDate).toISOString() : null;

    const imageUrl = extractImageUrl(b);
    const credibility = classifyDomainCredibility(link);

    out.push({
      id: `news-${category}-${i}-${title.slice(0, 14).replace(/[^a-z0-9]/gi, '')}`,
      title,
      summary,
      url: link,
      publisher,
      category,
      publishedAt,
      accessedAt,
      imageUrl,
      credibility,
      classification: classifyReportType(title, summary, publishedAt, 1),
      relatedStories: [],
      clusterSize: 1,
    });
  }
  return out;
}

export function clusterDuplicateStories(items: NewsIntelItem[]): NewsIntelItem[] {
  const sorted = [...items].sort((a, b) => {
    const ta = a.publishedAt ? Date.parse(a.publishedAt) : 0;
    const tb = b.publishedAt ? Date.parse(b.publishedAt) : 0;
    return tb - ta;
  });

  const clusters: Array<{ lead: NewsIntelItem; tokens: Set<string>; seenUrls: Set<string> }> = [];
  for (const item of sorted) {
    const tokens = titleTokens(item.title);
    let matched = false;
    for (const c of clusters) {
      if (c.seenUrls.has(item.url.toLowerCase())) {
        matched = true;
        break;
      }
      if (jaccardSimilarity(c.tokens, tokens) >= 0.45) {
        c.seenUrls.add(item.url.toLowerCase());
        c.lead.relatedStories.push({
          title: item.title,
          url: item.url,
          publisher: item.publisher,
          publishedAt: item.publishedAt,
        });
        c.lead.clusterSize = c.lead.relatedStories.length + 1;
        c.lead.classification = classifyReportType(
          c.lead.title,
          c.lead.summary,
          c.lead.publishedAt,
          c.lead.clusterSize,
        );
        matched = true;
        break;
      }
    }
    if (!matched) {
      clusters.push({
        lead: { ...item, relatedStories: [], clusterSize: 1 },
        tokens,
        seenUrls: new Set([item.url.toLowerCase()]),
      });
    }
  }
  return clusters.map((c) => c.lead);
}

const VALID_CATEGORIES = new Set<NewsCategory>([
  'breaking',
  'world',
  'india',
  'assam',
  'ai_tech',
  'science',
  'education',
  'psychology',
  'economics',
  'custom',
]);

export async function fetchNewsIntelligence(options: {
  category?: string;
  customTopic?: string;
  forceRefresh?: boolean;
  limit?: number;
} = {}): Promise<NewsIntelResponse> {
  const rawCat = (options.category || 'breaking').toLowerCase().trim();
  const category: NewsCategory = VALID_CATEGORIES.has(rawCat as NewsCategory)
    ? (rawCat as NewsCategory)
    : rawCat === 'ai' || rawCat === 'tech'
      ? 'ai_tech'
      : 'breaking';

  const customTopic = (options.customTopic || '').trim() || null;
  const limit = Math.max(4, Math.min(options.limit ?? 24, 36));
  const cacheKey = `${category}|${(customTopic || '').toLowerCase()}`;

  if (!options.forceRefresh) {
    const hit = newsCache.get(cacheKey);
    if (hit) return { ...hit, cached: true };
  }

  let targets: NewsSourceSpec[];
  if (category === 'custom' && customTopic) {
    targets = [
      {
        name: `News — ${customTopic}`,
        url: `https://news.google.com/rss/search?q=${encodeURIComponent(customTopic)}&hl=en-IN&gl=IN&ceid=IN:en`,
        category: 'breaking',
      },
    ];
  } else if (category === 'breaking') {
    targets = NEWS_SOURCES.filter(
      (s) => s.category === 'breaking' || s.category === 'world' || s.category === 'india',
    );
  } else {
    targets = NEWS_SOURCES.filter((s) => s.category === category);
  }

  const allItems: NewsIntelItem[] = [];
  const errors: string[] = [];

  await Promise.all(
    targets.map(async (src) => {
      try {
        const res = await fetchWithRetry(
          src.url,
          {
            headers: {
              'User-Agent': 'VISION-Desktop-Assistant/1.0 (+news-intelligence)',
              Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
            },
          },
          { timeoutMs: 6500, retries: 1 },
        );
        if (!res.ok) {
          errors.push(`${src.name}: HTTP ${res.status}`);
          return;
        }
        const xml = await res.text();
        const parsed = parseNewsRssXml(xml, src.name, category, targets.length > 3 ? 6 : 12);
        allItems.push(...parsed);
      } catch (err) {
        errors.push(`${src.name}: ${err instanceof Error ? err.message : 'unreachable'}`);
      }
    }),
  );

  const clustered = clusterDuplicateStories(allItems);
  const payload: NewsIntelResponse = {
    ok: clustered.length > 0 || errors.length === 0,
    category,
    customTopic,
    items: clustered.slice(0, limit),
    sourcesChecked: targets.map((t) => t.name),
    errors,
    cached: false,
    updatedAtIso: new Date().toISOString(),
  };

  if (clustered.length > 0) newsCache.set(cacheKey, payload);
  return payload;
}
