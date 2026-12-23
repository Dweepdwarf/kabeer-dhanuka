/**
 * Security, SSRF defense, sanitization, caching, and retry helpers
 * for VISION Live Web Intelligence & Research Engine.
 *
 * Security guarantees:
 * - Only http: and https: schemes permitted.
 * - Blocks loopback, private RFC1918, link-local, cloud metadata, and IPv6 ULA targets.
 * - Strips scripts/styles/iframes and decodes HTML/XML entities safely without DOM execution.
 * - Enforces byte size limits, timeouts, and bounded retries.
 */

import type { SourceCredibilityTier } from './researchTypes.ts';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  '0.0.0.0',
  '::',
  '::1',
  '[::1]',
  '[::]',
]);

function isPrivateIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b, c, d] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function parseIpv6Hextets(host: string): number[] | null {
  const clean = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean.includes(':')) return null;

  // Replace trailing dotted-quad IPv4 (e.g. ::ffff:127.0.0.1) with two hex groups
  let normalized = clean;
  const v4Tail = /:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(normalized);
  if (v4Tail) {
    const parts = v4Tail[1].split('.').map(Number);
    if (parts.some((n) => n < 0 || n > 255)) return null;
    const h1 = ((parts[0] << 8) | parts[1]).toString(16);
    const h2 = ((parts[2] << 8) | parts[3]).toString(16);
    normalized = normalized.slice(0, v4Tail.index + 1) + `${h1}:${h2}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) return null;

  const parseGroups = (seg: string) =>
    seg === '' ? [] : seg.split(':').map((g) => Number.parseInt(g, 16));

  const left = parseGroups(halves[0]);
  const right = halves.length === 2 ? parseGroups(halves[1]) : [];
  if (left.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) return null;
  if (right.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) return null;

  if (halves.length === 2) {
    const missing = 8 - (left.length + right.length);
    if (missing < 0) return null;
    return [...left, ...new Array(missing).fill(0), ...right];
  }
  return left.length === 8 ? left : null;
}

function isPrivateIpv6(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host.includes(':')) return false;
  if (host === '::1' || host === '::' || host.startsWith('fc') || host.startsWith('fd')) return true;
  if (host.startsWith('fe80') || host.startsWith('fe9') || host.startsWith('fea') || host.startsWith('feb')) return true;

  const hextets = parseIpv6Hextets(host);
  if (!hextets) {
    // Reject malformed IPv6 literals defensively
    return true;
  }

  const firstSixZero = hextets.slice(0, 6).every((h) => h === 0);
  // Unspecified (::) and loopback (::1)
  if (firstSixZero && hextets[6] === 0 && (hextets[7] === 0 || hextets[7] === 1)) return true;

  // IPv4-mapped (::ffff:a.b.c.d / ::ffff:7f00:1) or deprecated IPv4-compatible (::a.b.c.d)
  const isIpv4Mapped = hextets.slice(0, 5).every((h) => h === 0) && hextets[5] === 0xffff;
  if (isIpv4Mapped || firstSixZero) {
    const a = (hextets[6] >> 8) & 0xff;
    const b = hextets[6] & 0xff;
    const c = (hextets[7] >> 8) & 0xff;
    const d = hextets[7] & 0xff;
    return isPrivateIpv4(`${a}.${b}.${c}.${d}`);
  }

  // Unique local (fc00::/7) and link-local (fe80::/10)
  if ((hextets[0] & 0xfe00) === 0xfc00) return true;
  if ((hextets[0] & 0xffc0) === 0xfe80) return true;
  // Multicast (ff00::/8)
  if ((hextets[0] & 0xff00) === 0xff00) return true;
  return false;
}

export function validateExternalHttpUrl(raw: string): string | null {
  const clean = (raw || '').trim();
  if (!clean || clean.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (!host || host.endsWith('.local') || host.endsWith('.internal')) return null;
  if (BLOCKED_HOSTNAMES.has(host)) return null;
  if (isPrivateIpv4(host) || isPrivateIpv6(host)) return null;
  return parsed.toString();
}

export function extractDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return 'unknown';
  }
}

export function unwrapCdata(raw: string): string {
  return raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
}

export function decodeHtmlEntities(raw: string): string {
  return unwrapCdata(raw)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&lsquo;|&rsquo;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    });
}

export function stripHtmlToText(html: string): string {
  if (!html) return '';
  const unwrapped = unwrapCdata(html);
  const stripped = unwrapped
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
    .replace(/<form[\s\S]*?<\/form>/gi, ' ')
    .replace(/<button[\s\S]*?<\/button>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/blockquote)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(stripped)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function stripTagsSingleLine(raw: string): string {
  if (!raw) return '';
  // 1. Unwrap CDATA first so RSS feeds (The Hindu, BBC, TOI) don't lose URLs/titles
  // 2. Decode XML-escaped HTML entities (Google News RSS &lt;a href=...&gt;) before tag removal
  // 3. Remove script/style/comments/HTML tags cleanly without breaking math like "x < 5"
  // 4. Decode any remaining entities (e.g. &amp; -> &)
  const decodedOnce = decodeHtmlEntities(unwrapCdata(raw));
  const stripped = decodedOnce
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/?[a-z][a-z0-9:_-]*(?:\s[^>]*)?\/?>/gi, ' ');
  return decodeHtmlEntities(stripped).replace(/\s+/g, ' ').trim();
}

const PRIMARY_ACADEMIC_DOMAINS = [
  'arxiv.org',
  'openalex.org',
  'pubmed.ncbi.nlm.nih.gov',
  'pmc.ncbi.nlm.nih.gov',
  'nature.com',
  'science.org',
  'cell.com',
  'thelancet.com',
  'nejm.org',
  'pnas.org',
  'ieee.org',
  'acm.org',
  'springer.com',
  'sciencedirect.com',
  'wiley.com',
  'oxfordacademic.com',
  'cambridge.org',
  'crossref.org',
  'semanticscholar.org',
  'nih.gov',
  'plos.org',
  'frontiersin.org',
  'biorxiv.org',
  'medrxiv.org',
];

const ESTABLISHED_MEDIA_DOMAINS = [
  'reuters.com',
  'apnews.com',
  'bbc.com',
  'bbc.co.uk',
  'theguardian.com',
  'nytimes.com',
  'washingtonpost.com',
  'economist.com',
  'ft.com',
  'thehindu.com',
  'indianexpress.com',
  'ndtv.com',
  'timesofindia.indiatimes.com',
  'hindustantimes.com',
  'assamtribune.com',
  'sentinelassam.com',
  'arstechnica.com',
  'theverge.com',
  'wired.com',
  'techcrunch.com',
  'news.mit.edu',
  'sciencedaily.com',
  'scientificamerican.com',
  'quantamagazine.org',
  'aljazeera.com',
  'dw.com',
  'npr.org',
  'livemint.com',
  'business-standard.com',
];

const OFFICIAL_DOCS_DOMAINS = [
  'developer.mozilla.org',
  'docs.python.org',
  'react.dev',
  'nodejs.org',
  'typescript.org',
  'typescriptlang.org',
  'who.int',
  'un.org',
  'nasa.gov',
  'esa.int',
  'cdc.gov',
  'openai.com',
  'anthropic.com',
  'ai.google.dev',
  'deepmind.google',
  'pytorch.org',
  'huggingface.co',
  'github.com',
  'w3.org',
  'rbi.org.in',
  'isro.gov.in',
];

const COMMUNITY_DOMAINS = [
  'reddit.com',
  'news.ycombinator.com',
  'stackoverflow.com',
  'stackexchange.com',
  'medium.com',
  'dev.to',
  'quora.com',
  'x.com',
  'twitter.com',
];

export function classifyDomainCredibility(urlOrDomain: string): SourceCredibilityTier {
  const domain = urlOrDomain.includes('://') ? extractDomain(urlOrDomain) : urlOrDomain.toLowerCase().replace(/^www\./, '');
  if (
    domain.endsWith('.edu') ||
    domain.endsWith('.ac.uk') ||
    domain.endsWith('.ac.in') ||
    PRIMARY_ACADEMIC_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))
  ) {
    return 'primary_academic';
  }
  if (domain.includes('wikipedia.org') || domain.includes('britannica.com') || domain.includes('wikimedia.org')) {
    return 'encyclopedic';
  }
  if (domain.endsWith('.gov') || domain.endsWith('.gov.in') || OFFICIAL_DOCS_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) {
    return 'official_docs';
  }
  if (ESTABLISHED_MEDIA_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) {
    return 'established_media';
  }
  if (COMMUNITY_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) {
    return 'community';
  }
  return 'general_web';
}

export class TtlCache<T> {
  private readonly store = new Map<string, { at: number; value: T }>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(ttlMs: number, maxEntries = 120) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
  }

  get(key: string): T | null {
    const hit = this.store.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > this.ttlMs) {
      this.store.delete(key);
      return null;
    }
    return hit.value;
  }

  set(key: string, value: T): void {
    if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) this.store.delete(oldestKey);
    }
    this.store.set(key, { at: Date.now(), value });
  }

  clear(): void {
    this.store.clear();
  }
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  options: { timeoutMs?: number; retries?: number; maxBytes?: number } = {},
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const retries = options.retries ?? 1;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status >= 500 || res.status === 429) {
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
          continue;
        }
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Network request failed.');
}

export async function readResponseTextCapped(res: Response, maxBytes = 650_000): Promise<{ text: string; truncated: boolean }> {
  const body = res.body;
  if (!body) {
    const t = await res.text();
    if (t.length > maxBytes) return { text: t.slice(0, maxBytes), truncated: true };
    return { text: t, truncated: false };
  }
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let total = 0;
  let out = '';
  let truncated = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      const remaining = Math.max(0, maxBytes - (total - value.byteLength));
      out += decoder.decode(value.slice(0, remaining), { stream: false });
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
    out += decoder.decode(value, { stream: true });
  }
  if (!truncated) out += decoder.decode();
  return { text: out, truncated };
}
