/**
 * JARVIS Live News Intelligence Service.
 *
 * Fetches real headlines exclusively from allowlisted free public RSS/Atom feeds
 * across World, India, Assam & Northeast India, Politics, Tech & AI, Science,
 * Education, Psychology, Economics, Environment, Health, Business, Space,
 * Cybersecurity, and custom topics.
 *
 * Features:
 * - Groups duplicate coverage of the same event via token-overlap clustering.
 * - Classifies reports honestly as breaking / developing / opinion / editorial / confirmed / unverified.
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
import { recordCacheHit, recordProviderOutcome } from './providerHealthService.ts';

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
  // India — National (prioritizing credible Indian & international India desks)
  { name: 'The Hindu', url: 'https://www.thehindu.com/news/national/feeder/default.rss', category: 'india' },
  { name: 'The Indian Express', url: 'https://indianexpress.com/section/india/feed/', category: 'india' },
  { name: 'Hindustan Times', url: 'https://www.hindustantimes.com/feeds/rss/india-news/rssfeed.xml', category: 'india' },
  { name: 'NDTV India', url: 'https://feeds.feedburner.com/ndtvnews-india-news', category: 'india' },
  { name: 'BBC News India', url: 'https://feeds.bbci.co.uk/news/world/asia/india/rss.xml', category: 'india' },
  {
    name: 'Reuters India',
    url: 'https://news.google.com/rss/search?q=site:reuters.com+India&hl=en-IN&gl=IN&ceid=IN:en',
    category: 'india',
  },
  {
    name: 'The Economic Times',
    url: 'https://economictimes.indiatimes.com/news/india/rssfeeds/81582957.cms',
    category: 'india',
  },
  {
    name: 'Mint',
    url: 'https://www.livemint.com/rss/news',
    category: 'india',
  },
  // Assam & Northeast India
  {
    name: 'The Assam Tribune',
    url: 'https://news.google.com/rss/search?q=site:assamtribune.com+Assam&hl=en-IN&gl=IN&ceid=IN:en',
    category: 'assam',
  },
  {
    name: 'EastMojo Northeast',
    url: 'https://news.google.com/rss/search?q=site:eastmojo.com+Assam+OR+Northeast&hl=en-IN&gl=IN&ceid=IN:en',
    category: 'assam',
  },
  {
    name: 'The Sentinel Assam',
    url: 'https://news.google.com/rss/search?q=site:sentinelassam.com+Assam&hl=en-IN&gl=IN&ceid=IN:en',
    category: 'assam',
  },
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
  // Politics & Governance
  { name: 'BBC Politics', url: 'https://feeds.bbci.co.uk/news/politics/rss.xml', category: 'politics' },
  {
    name: 'Google News — India Politics',
    url: 'https://news.google.com/rss/search?q=India+politics+parliament+governance&hl=en-IN&gl=IN&ceid=IN:en',
    category: 'politics',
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
  // Psychology & Mental Health
  {
    name: 'ScienceDaily — Psychology',
    url: 'https://www.sciencedaily.com/rss/mind_brain/psychology.xml',
    category: 'psychology',
  },
  // Economics & Finance
  { name: 'BBC Business', url: 'https://feeds.bbci.co.uk/news/business/rss.xml', category: 'economics' },
  {
    name: 'The Hindu Business',
    url: 'https://www.thehindu.com/business/Economy/feeder/default.rss',
    category: 'economics',
  },
  // Environment & Climate
  {
    name: 'ScienceDaily — Earth & Climate',
    url: 'https://www.sciencedaily.com/rss/earth_climate.xml',
    category: 'environment',
  },
  { name: 'BBC Science & Environment', url: 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml', category: 'environment' },
  // Health & Medicine
  { name: 'BBC Health', url: 'https://feeds.bbci.co.uk/news/health/rss.xml', category: 'health' },
  { name: 'ScienceDaily — Health', url: 'https://www.sciencedaily.com/rss/top/health.xml', category: 'health' },
  // Business & Industry
  {
    name: 'Google News — Business & Industry',
    url: 'https://news.google.com/rss/headlines/section/topic/BUSINESS.en_in?hl=en-IN&gl=IN&ceid=IN:en',
    category: 'business',
  },
  // Space & Astronomy
  { name: 'NASA Breaking News', url: 'https://www.nasa.gov/rss/dyn/breaking_news.rss', category: 'space' },
  { name: 'Space.com', url: 'https://www.space.com/feeds/all', category: 'space' },
  // Cybersecurity
  { name: 'The Hacker News', url: 'https://feeds.feedburner.com/TheHackersNews', category: 'cybersecurity' },
  { name: 'Krebs on Security', url: 'https://krebsonsecurity.com/feed/', category: 'cybersecurity' },
  // Sports
  {
    name: 'Google News — Sports India',
    url: 'https://news.google.com/rss/headlines/section/topic/SPORTS.en_in?hl=en-IN&gl=IN&ceid=IN:en',
    category: 'sports',
  },
  { name: 'ESPN / The Hindu Sport', url: 'https://www.thehindu.com/sport/feeder/default.rss', category: 'sports' },
  // Entertainment
  {
    name: 'Google News — Entertainment India',
    url: 'https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT.en_in?hl=en-IN&gl=IN&ceid=IN:en',
    category: 'entertainment',
  },
  { name: 'The Hindu Entertainment', url: 'https://www.thehindu.com/entertainment/feeder/default.rss', category: 'entertainment' },
];

export const NEWS_CATEGORY_LABELS: Record<NewsCategory, string> = {
  breaking: 'Top Stories',
  world: 'International',
  india: 'National (India)',
  assam: 'Assam & Northeast',
  politics: 'Politics & Government',
  ai_tech: 'Science & Technology',
  science: 'Science & Research',
  education: 'Education',
  psychology: 'Psychology & Health',
  economics: 'Business & Economy',
  environment: 'Environment & Climate',
  health: 'Health & Medicine',
  business: 'Business & Economy',
  space: 'Space & Science',
  cybersecurity: 'Cybersecurity',
  sports: 'Sports',
  entertainment: 'Entertainment',
  custom: 'Topic Brief',
};

const newsCache = new TtlCache<NewsIntelResponse>(8 * 60 * 1000, 80);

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
  if (/\b(editorial|leading article)\b/.test(text)) {
    return 'editorial';
  }
  if (/\b(opinion|commentary|op-ed|column|perspective|analysis:|review:)\b/.test(text)) {
    return 'opinion';
  }
  if (/\b(unconfirmed|rumou?r|unverified|allegedly|speculat)\b/.test(text)) {
    return 'unverified';
  }
  const ageHours = publishedAt ? (Date.now() - Date.parse(publishedAt)) / 3_600_000 : Number.POSITIVE_INFINITY;
  if (/\b(breaking|just in|live updates?|urgent|earthquake|flash)\b/.test(text) || ageHours <= 3) {
    return 'breaking';
  }
  if (/\b(developing|live|updates?|reports? suggest)\b/.test(text)) {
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

    // Extract publisher tag & original source URL if Google News RSS provides <source url="...">
    const sourceMatch = /<source(?:\s[^>]*?url=["']([^"']+)["'][^>]*)?>([\s\S]*?)<\/source>/i.exec(b);
    const sourceUrl = sourceMatch?.[1] ? validateExternalHttpUrl(sourceMatch[1]) : null;
    const sourceTag = sourceMatch?.[2] ? stripTagsSingleLine(sourceMatch[2]) : extractTagRaw(b, 'source');
    const publisher = sourceTag || defaultPublisher;
    if (sourceTag && title.endsWith(` - ${sourceTag}`)) {
      title = title.slice(0, -(` - ${sourceTag}`).length).trim();
    }

    const summaryRaw =
      extractTagRaw(b, 'description') ||
      extractTagRaw(b, 'summary') ||
      extractTagRaw(b, 'content');
    const normSum = summaryRaw.toLowerCase().replace(/[^a-z0-9]/g, '');
    const normTitle = title.toLowerCase().replace(/[^a-z0-9]/g, '');
    const normTitlePub = `${title} ${publisher}`.toLowerCase().replace(/[^a-z0-9]/g, '');
    const summary =
      summaryRaw &&
      normSum !== normTitle &&
      normSum !== normTitlePub &&
      !normSum.startsWith(normTitle)
        ? summaryRaw.slice(0, 280)
        : '';

    const dateRaw =
      extractTagRaw(b, 'pubDate') ||
      extractTagRaw(b, 'published') ||
      extractTagRaw(b, 'updated');
    const parsedDate = dateRaw ? Date.parse(dateRaw) : Number.NaN;
    const publishedAt = Number.isFinite(parsedDate) ? new Date(parsedDate).toISOString() : null;

    const imageUrl = extractImageUrl(b);
    const credibility = classifyDomainCredibility(sourceUrl || link);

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
  'politics',
  'ai_tech',
  'science',
  'education',
  'psychology',
  'economics',
  'environment',
  'health',
  'business',
  'space',
  'cybersecurity',
  'sports',
  'entertainment',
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
      : rawCat === 'climate'
        ? 'environment'
        : rawCat === 'cyber' || rawCat === 'security'
          ? 'cybersecurity'
          : rawCat === 'astronomy'
            ? 'space'
            : rawCat === 'medicine'
              ? 'health'
              : 'breaking';

  const customTopic = (options.customTopic || '').trim() || null;
  const limit = Math.max(4, Math.min(options.limit ?? 24, 36));
  const cacheKey = `${category}|${(customTopic || '').toLowerCase()}`;

  if (!options.forceRefresh) {
    const hit = newsCache.get(cacheKey);
    if (hit) {
      recordCacheHit('rss_news');
      return { ...hit, cached: true };
    }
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
  const started = Date.now();

  await Promise.all(
    targets.map(async (src) => {
      try {
        const res = await fetchWithRetry(
          src.url,
          {
            headers: {
              'User-Agent': 'JARVIS-Global-Search/1.0 (+news-intelligence)',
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
  recordProviderOutcome('rss_news', {
    ok: clustered.length > 0,
    latencyMs: Date.now() - started,
    error: clustered.length > 0 ? null : errors[0] || 'No RSS feeds reachable',
    status: clustered.length > 0 ? 'online' : 'degraded',
  });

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
