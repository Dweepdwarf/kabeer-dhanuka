/**
 * JARVIS Shopping & Product Discovery Service.
 *
 * Indian-prioritized budget/comparison product discovery using ONLY free,
 * permitted infrastructure (hosted FreeSearch API when configured + direct
 * retailer discovery links).
 *
 * Strict honesty rules:
 * - Never scrapes protected e-commerce pages or bypasses anti-bot protections.
 * - Never fabricates prices, discounts, stock status, ratings, or reviews.
 * - Always clearly marks prices parsed from search snippets as `priceVerified: false`
 *   so the user confirms live pricing and availability directly on the retailer page.
 */

import type {
  ExternalDiscoveryLink,
  ShoppingProduct,
  ShoppingSearchResponse,
} from './researchTypes.ts';
import { extractDomain, stripTagsSingleLine, validateExternalHttpUrl } from './security.ts';
import { isFreeSearchConfigured, searchFreeSearch } from './freeSearchProvider.ts';
import { performWebSearch } from './webSearchService.ts';

export function parseBudgetInr(raw: string): number | null {
  const clean = (raw || '').replace(/,/g, '');
  const m =
    /(?:under|below|within|budget(?:\s+of)?|max|less\s+than|up\s*to)\s*(?:₹|rs\.?|inr)?\s*(\d{1,7}(?:\.\d+)?)\s*(k)?\b/i.exec(clean) ||
    /(?:₹|rs\.?|inr)\s*(\d{1,7}(?:\.\d+)?)\s*(k)?\b/i.exec(clean);
  if (!m) return null;
  const num = Number.parseFloat(m[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  const value = Math.round(m[2] ? num * 1000 : num);
  return value >= 100 ? value : null;
}

export function extractPriceInrFromSnippet(text: string): number | null {
  const clean = (text || '').replace(/,/g, '');
  const m = /(?:₹|rs\.?|inr)\s*(\d{2,7})/i.exec(clean);
  if (!m) return null;
  const val = Number.parseInt(m[1], 10);
  return Number.isFinite(val) && val >= 50 && val <= 5_000_000 ? val : null;
}

export function buildIndianRetailerLinks(query: string, budgetInr: number | null): ExternalDiscoveryLink[] {
  const cleanQ = query.trim();
  const qWithBudget = budgetInr ? `${cleanQ} under ${budgetInr}` : cleanQ;
  const enc = encodeURIComponent(cleanQ);
  const encBudget = encodeURIComponent(qWithBudget);
  const amazonMax = budgetInr ? `&high-price=${budgetInr}` : '';

  return [
    {
      id: 'amazon_in',
      name: 'Amazon India',
      url: `https://www.amazon.in/s?k=${enc}${amazonMax}`,
      accessType: 'publisher',
      note: budgetInr ? `Direct search filtered up to ₹${budgetInr.toLocaleString('en-IN')}` : 'Verify live price, seller & delivery',
    },
    {
      id: 'flipkart',
      name: 'Flipkart',
      url: `https://www.flipkart.com/search?q=${encBudget}`,
      accessType: 'publisher',
      note: 'Verify live price, ratings & availability',
    },
    {
      id: 'croma',
      name: 'Croma',
      url: `https://www.croma.com/searchB?q=${enc}%3Arelevance`,
      accessType: 'publisher',
      note: 'Indian electronics & appliances retailer',
    },
    {
      id: 'reliance_digital',
      name: 'Reliance Digital',
      url: `https://www.reliancedigital.in/search?q=${enc}:relevance`,
      accessType: 'publisher',
      note: 'Verify live pricing & warranty terms',
    },
    {
      id: 'smartprix',
      name: 'Smartprix Compare',
      url: `https://www.smartprix.com/products/?q=${enc}`,
      accessType: 'index',
      note: 'Specs & comparison lookup (Indian market)',
    },
  ];
}

function labelRetailer(domain: string): string {
  const d = domain.toLowerCase();
  if (d.includes('amazon.in')) return 'Amazon India';
  if (d.includes('amazon.')) return 'Amazon';
  if (d.includes('flipkart.')) return 'Flipkart';
  if (d.includes('croma.')) return 'Croma';
  if (d.includes('reliancedigital.')) return 'Reliance Digital';
  if (d.includes('myntra.')) return 'Myntra';
  if (d.includes('smartprix.')) return 'Smartprix';
  if (d.includes('91mobiles.')) return '91mobiles';
  if (d.includes('jiomart.')) return 'JioMart';
  return domain;
}

export async function discoverProducts(options: {
  query: string;
  budgetInr?: number | null;
  region?: 'IN' | 'GLOBAL';
  limit?: number;
  scopeKey?: string;
}): Promise<ShoppingSearchResponse> {
  const scope = (options.scopeKey || '').trim() || 'local_workspace';
  const rawQuery = (options.query || '').trim();
  const region: 'IN' | 'GLOBAL' = options.region || 'IN';
  const accessedAt = new Date().toISOString();
  const inferredBudget = options.budgetInr ?? parseBudgetInr(rawQuery);
  const cleanProductQuery = rawQuery
    .replace(/\b(?:under|below|within|less\s+than|up\s*to)\s*(?:₹|rs\.?|inr)?\s*[\d,.]+\s*k?\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim() || rawQuery;

  const retailerSearchLinks = buildIndianRetailerLinks(cleanProductQuery, inferredBudget);
  const freeSearchConfigured = isFreeSearchConfigured(scope);
  const errors: string[] = [];

  if (!rawQuery) {
    return {
      ok: false,
      query: '',
      budgetInr: null,
      region,
      products: [],
      retailerSearchLinks: [],
      honestyNote: 'Provide a product name or category to search.',
      providerUsed: 'links_only',
      freeSearchConfigured,
      errors: ['Product query is required.'],
      accessedAt,
    };
  }

  const limit = Math.max(4, Math.min(options.limit ?? 10, 15));
  const searchQuery =
    region === 'IN'
      ? `${cleanProductQuery}${inferredBudget ? ` under ${inferredBudget} INR` : ''} India price specs`
      : `${cleanProductQuery} price specs review`;

  // 1. Try hosted FreeSearch API first (best web coverage for product discovery)
  if (freeSearchConfigured) {
    const fsRes = await searchFreeSearch({
      query: searchQuery,
      category: 'shopping',
      region: region === 'IN' ? 'in-en' : 'wt-wt',
      maxResults: limit,
      scopeKey: scope,
    });
    if (fsRes.error) errors.push(fsRes.error);
    if (fsRes.results.length > 0) {
      const products: ShoppingProduct[] = fsRes.results.map((r, i) => {
        const parsedPrice = extractPriceInrFromSnippet(`${r.title} ${r.snippet}`);
        return {
          id: `shop-fs-${i}-${r.id}`,
          title: stripTagsSingleLine(r.title).slice(0, 180),
          url: r.url,
          retailer: labelRetailer(r.domain),
          snippet: stripTagsSingleLine(r.snippet).slice(0, 300),
          priceInr: parsedPrice,
          priceDisplay: parsedPrice
            ? `~₹${parsedPrice.toLocaleString('en-IN')} (snippet — verify live)`
            : 'Price not verified in snippet',
          priceVerified: false,
          availabilityNote: 'Check retailer page for live price, stock & warranty.',
          withinBudget:
            parsedPrice !== null && inferredBudget !== null ? parsedPrice <= inferredBudget : null,
          sourceEngine: r.sourceEngine || 'FreeSearch',
          accessedAt,
        };
      });
      return {
        ok: true,
        query: cleanProductQuery,
        budgetInr: inferredBudget,
        region,
        products,
        retailerSearchLinks,
        honestyNote:
          'Prices shown above are extracted from search snippets only and are NOT live-verified. Always confirm final price, seller, warranty, and stock directly on the retailer page.',
        providerUsed: 'freesearch',
        freeSearchConfigured: true,
        errors,
        accessedAt,
      };
    }
  }

  // 2. Fallback to free public APIs (Wikipedia/HN/DDG) + direct verified Indian retailer links
  const pub = await performWebSearch({
    query: cleanProductQuery,
    category: 'shopping',
    preferredProvider: 'public',
    limit: 6,
  });
  if (pub.errors.length) errors.push(...pub.errors);

  const products: ShoppingProduct[] = pub.results
    .filter((r) => Boolean(validateExternalHttpUrl(r.url)))
    .map((r, i) => {
      const parsedPrice = extractPriceInrFromSnippet(`${r.title} ${r.snippet}`);
      const domain = extractDomain(r.url);
      return {
        id: `shop-pub-${i}-${r.id}`,
        title: stripTagsSingleLine(r.title).slice(0, 180),
        url: r.url,
        retailer: labelRetailer(domain),
        snippet: stripTagsSingleLine(r.snippet).slice(0, 300),
        priceInr: parsedPrice,
        priceDisplay: parsedPrice
          ? `~₹${parsedPrice.toLocaleString('en-IN')} (unverified snippet)`
          : 'Live price unavailable without FreeSearch',
        priceVerified: false,
        availabilityNote: 'Open retailer link below for live Indian pricing & stock.',
        withinBudget:
          parsedPrice !== null && inferredBudget !== null ? parsedPrice <= inferredBudget : null,
        sourceEngine: r.sourceEngine || 'public',
        accessedAt,
      };
    });

  return {
    ok: true,
    query: cleanProductQuery,
    budgetInr: inferredBudget,
    region,
    products,
    retailerSearchLinks,
    honestyNote: freeSearchConfigured
      ? 'Live retailer prices could not be verified from the current response. Use the direct Indian retailer search links below to check live pricing, ratings, and stock.'
      : 'FreeSearch API is not configured on the server yet, so live store listings cannot be queried directly. Use the verified Indian retailer links below — JARVIS never fabricates prices, ratings, or availability.',
    providerUsed: products.length > 0 ? 'public' : 'links_only',
    freeSearchConfigured,
    errors,
    accessedAt,
  };
}
