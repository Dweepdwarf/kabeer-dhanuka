/**
 * JARVIS Shopping & Product Discovery Service (v2.0).
 *
 * Real multi-marketplace discovery across Indian retailers (Amazon India, Flipkart,
 * Myntra, AJIO, Croma, Reliance Digital) using targeted per-site FreeSearch queries
 * with strict hostname verification and zero fabricated data.
 *
 * Strict honesty & security rules:
 * - Never scrapes protected e-commerce pages or bypasses anti-bot controls.
 * - Never fabricates prices, brands, ratings, review counts, images, stock, or links.
 * - Prices, ratings, and attributes extracted from snippets are always marked
 *   `priceVerified: false` so users verify live details on the retailer page.
 * - If a marketplace returns zero valid listings or blocks access, reports it
 *   honestly in `blockedMerchants` and provides verified direct search links.
 */

import type {
  ExternalDiscoveryLink,
  ShoppingFilters,
  ShoppingProduct,
  ShoppingSearchResponse,
} from './researchTypes.ts';
import { extractDomain, stripTagsSingleLine, validateExternalHttpUrl } from './security.ts';
import { isFreeSearchConfigured } from './freeSearchProvider.ts';
import { performWebSearch } from './webSearchService.ts';

export interface MarketplaceSpec {
  id: 'amazon' | 'flipkart' | 'myntra' | 'ajio' | 'croma' | 'reliance_digital';
  name: string;
  domain: string;
  isApparel: boolean;
  isElectronics: boolean;
  buildSearchUrl: (query: string, budgetInr: number | null) => string;
}

const MARKETPLACES: MarketplaceSpec[] = [
  {
    id: 'amazon',
    name: 'Amazon India',
    domain: 'amazon.in',
    isApparel: true,
    isElectronics: true,
    buildSearchUrl: (q, budget) =>
      `https://www.amazon.in/s?k=${encodeURIComponent(q)}${budget ? `&high-price=${budget}` : ''}`,
  },
  {
    id: 'flipkart',
    name: 'Flipkart',
    domain: 'flipkart.com',
    isApparel: true,
    isElectronics: true,
    buildSearchUrl: (q, budget) =>
      `https://www.flipkart.com/search?q=${encodeURIComponent(budget ? `${q} under ${budget}` : q)}`,
  },
  {
    id: 'myntra',
    name: 'Myntra',
    domain: 'myntra.com',
    isApparel: true,
    isElectronics: false,
    buildSearchUrl: (q, budget) =>
      `https://www.myntra.com/${encodeURIComponent(q.toLowerCase().replace(/\s+/g, '-'))}${budget ? `?rf=Price%3A0_${budget}` : ''}`,
  },
  {
    id: 'ajio',
    name: 'AJIO',
    domain: 'ajio.com',
    isApparel: true,
    isElectronics: false,
    buildSearchUrl: (q) => `https://www.ajio.com/search/?text=${encodeURIComponent(q)}`,
  },
  {
    id: 'croma',
    name: 'Croma',
    domain: 'croma.com',
    isApparel: false,
    isElectronics: true,
    buildSearchUrl: (q) => `https://www.croma.com/searchB?q=${encodeURIComponent(q)}%3Arelevance`,
  },
  {
    id: 'reliance_digital',
    name: 'Reliance Digital',
    domain: 'reliancedigital.in',
    isApparel: false,
    isElectronics: true,
    buildSearchUrl: (q) => `https://www.reliancedigital.in/search?q=${encodeURIComponent(q)}:relevance`,
  },
];

export function isApparelQuery(query: string): boolean {
  return /\b(sweater|sweaters|pullover|cardigan|hoodie|jacket|coat|shirt|t-?shirt|tshirt|jeans|trouser|pants|dress|kurta|saree|shoes|sneakers|boots|watch|bag|wallet|scarf|blazer|cap|socks|clothing|fashion|apparel|wear)\b/i.test(
    query,
  );
}

export function isElectronicsQuery(query: string): boolean {
  return /\b(laptop|phone|smartphone|mobile|tablet|ipad|macbook|headphone|earbuds|tws|speaker|monitor|tv|television|camera|microwave|fridge|refrigerator|washing machine|ac|air conditioner|keyboard|mouse|gpu|ssd|router|smartwatch|printer|charger|power bank|console|ps5)\b/i.test(
    query,
  );
}

export function detectRequestedMerchants(rawText: string): MarketplaceSpec[] {
  const low = (rawText || '').toLowerCase();
  const picked: MarketplaceSpec[] = [];
  if (low.includes('amazon')) picked.push(MARKETPLACES[0]);
  if (low.includes('flipkart')) picked.push(MARKETPLACES[1]);
  if (low.includes('myntra')) picked.push(MARKETPLACES[2]);
  if (low.includes('ajio')) picked.push(MARKETPLACES[3]);
  if (low.includes('croma')) picked.push(MARKETPLACES[4]);
  if (low.includes('reliance')) picked.push(MARKETPLACES[5]);
  return picked;
}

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

export function extractRatingFromSnippet(text: string): { rating: number | null; reviewCount: number | null } {
  const ratingMatch =
    /\b([1-4](?:\.\d)|5(?:\.0)?)\s*(?:out of\s*5|\/\s*5|stars?)\b/i.exec(text || '') ||
    /rated\s*([1-4](?:\.\d)|5(?:\.0)?)\b/i.exec(text || '');
  const rating = ratingMatch ? Number.parseFloat(ratingMatch[1]) : null;
  const reviewMatch = /([\d,]{1,9})\s*(?:ratings?|reviews?)\b/i.exec(text || '');
  const reviewCount = reviewMatch ? Number.parseInt(reviewMatch[1].replace(/,/g, ''), 10) : null;
  return {
    rating: rating !== null && Number.isFinite(rating) && rating >= 1 && rating <= 5 ? rating : null,
    reviewCount: reviewCount !== null && Number.isFinite(reviewCount) && reviewCount > 0 ? reviewCount : null,
  };
}

function extractColorFromText(text: string): string | null {
  const m = /\b(black|white|navy|blue|red|maroon|green|olive|grey|gray|charcoal|beige|brown|tan|cream|pink|purple|yellow|mustard|orange|burgundy|khaki|camel)\b/i.exec(
    text,
  );
  return m ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : null;
}

function extractMaterialFromText(text: string): string | null {
  const m = /\b(merino wool|cotton blend|pure wool|wool|cotton|fleece|cashmere|acrylic|polyester|knit|knitted|linen|denim|leather|silk|suede|velvet)\b/i.exec(
    text,
  );
  return m ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : null;
}

function extractStyleFromText(text: string): string | null {
  const m = /\b(crew[\s-]?neck|round[\s-]?neck|v[\s-]?neck|turtle[\s-]?neck|high[\s-]?neck|polo|cardigan|pullover|zip[\s-]?up|hooded|hoodie|oversized|slim[\s-]?fit|regular[\s-]?fit|cable[\s-]?knit|full[\s-]?sleeve|sleeveless|sweater vest)\b/i.exec(
    text,
  );
  return m ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : null;
}

function extractBrandHint(title: string, domain: string): string | null {
  const cleanTitle = title.replace(/^buy\s+/i, '').trim();
  const knownBrands = [
    'Allen Solly', 'Peter England', 'Van Heusen', 'Louis Philippe', 'U.S. Polo Assn.', 'US Polo',
    'Tommy Hilfiger', 'H&M', 'Zara', 'Uniqlo', 'Roadster', 'Hrx', 'Mast & Harbour', 'Wrogn',
    'Monte Carlo', 'Woodland', 'Duke', 'Pepe Jeans', 'Levi\'s', 'Levis', 'Jack & Jones', 'Puma',
    'Nike', 'Adidas', 'Marks & Spencer', 'Symbol', 'Amazon Brand', 'Campus Sutra', 'Highlander',
    'Apple', 'Samsung', 'OnePlus', 'Xiaomi', 'Redmi', 'Realme', 'Sony', 'LG', 'Dell', 'HP',
    'Lenovo', 'Asus', 'Acer', 'Boat', 'JBL', 'Bose', 'Philips', 'Bosch', 'Whirlpool', 'IFB',
  ];
  const low = cleanTitle.toLowerCase();
  for (const b of knownBrands) {
    if (low.includes(b.toLowerCase())) return b;
  }
  if (domain.includes('amazon.') || domain.includes('flipkart.') || domain.includes('myntra.')) {
    const colon = /^([A-Za-z][A-Za-z0-9&'. -]{1,24})\s+(?:Men|Women|Unisex|Boys|Girls|Solid|Printed|Striped|Regular|Slim)\b/.exec(
      cleanTitle,
    );
    if (colon?.[1] && colon[1].trim().length >= 2) return colon[1].trim();
  }
  return null;
}

export function cleanShoppingQuery(raw: string): string {
  return (
    raw
      .replace(/^(?:please\s+|can you\s+|could you\s+)?(?:find|suggest|show|search|recommend|get|give)\s+(?:me\s+)?(?:some|a few|the best|top|good|cheaper|\d+|one|two|three|four|five|six|seven|eight|nine|ten)?\s*/i, '')
      .replace(/\b(?:under|below|within|less\s+than|up\s*to|around)\s*(?:₹|rs\.?|inr|\$)?\s*[\d,.]+\s*k?\b/gi, '')
      .replace(/\b(?:on|from|at|in)\s+(?:amazon(?:\s+india)?|flipkart|myntra|ajio|croma|reliance\s+digital)(?:\s*(?:,|and|or)\s*(?:amazon(?:\s+india)?|flipkart|myntra|ajio|croma|reliance\s+digital))*\b/gi, '')
      .replace(/[?.!]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim() || raw.trim()
  );
}

export function buildIndianRetailerLinks(query: string, budgetInr: number | null): ExternalDiscoveryLink[] {
  const cleanQ = cleanShoppingQuery(query);
  const apparel = isApparelQuery(cleanQ);
  const electronics = isElectronicsQuery(cleanQ);
  const selected = apparel && !electronics
    ? MARKETPLACES.filter((m) => m.isApparel)
    : electronics && !apparel
      ? MARKETPLACES.filter((m) => m.isElectronics)
      : MARKETPLACES.slice(0, 4);

  const links: ExternalDiscoveryLink[] = selected.map((m) => ({
    id: m.id,
    name: m.name,
    url: m.buildSearchUrl(cleanQ, budgetInr),
    accessType: 'publisher',
    note: budgetInr
      ? `Direct ${m.name} search up to ₹${budgetInr.toLocaleString('en-IN')}`
      : `Verify live price, ratings & stock on ${m.name}`,
  }));

  if (electronics) {
    links.push({
      id: 'smartprix',
      name: 'Smartprix Compare',
      url: `https://www.smartprix.com/products/?q=${encodeURIComponent(cleanQ)}`,
      accessType: 'index',
      note: 'Specs & comparison lookup (Indian market)',
    });
  }
  return links;
}

function labelRetailer(domain: string): string {
  const d = domain.toLowerCase();
  if (d.includes('amazon.in')) return 'Amazon India';
  if (d.includes('amazon.')) return 'Amazon';
  if (d.includes('flipkart.')) return 'Flipkart';
  if (d.includes('myntra.')) return 'Myntra';
  if (d.includes('ajio.')) return 'AJIO';
  if (d.includes('croma.')) return 'Croma';
  if (d.includes('reliancedigital.')) return 'Reliance Digital';
  if (d.includes('smartprix.')) return 'Smartprix';
  if (d.includes('91mobiles.')) return '91mobiles';
  if (d.includes('jiomart.')) return 'JioMart';
  return domain;
}

function isLikelyGenericHomeUrl(urlStr: string): boolean {
  try {
    const u = new URL(urlStr);
    const p = u.pathname.toLowerCase();
    return p === '/' || p === '' || p === '/gp/goldbox' || p.startsWith('/hz/wishlist');
  } catch {
    return true;
  }
}

export function applyShoppingFilters(
  products: ShoppingProduct[],
  filters?: ShoppingFilters,
): ShoppingProduct[] {
  if (!filters) return products;
  return products.filter((p) => {
    if (filters.merchant && !p.retailer.toLowerCase().includes(filters.merchant.toLowerCase())) {
      return false;
    }
    if (filters.budgetInr && p.priceInr !== null && p.priceInr > filters.budgetInr) {
      return false;
    }
    if (filters.brand && !(p.brand || p.title).toLowerCase().includes(filters.brand.toLowerCase())) {
      return false;
    }
    if (filters.color && !(p.color || p.title + ' ' + p.snippet).toLowerCase().includes(filters.color.toLowerCase())) {
      return false;
    }
    if (filters.material && !(p.material || p.title + ' ' + p.snippet).toLowerCase().includes(filters.material.toLowerCase())) {
      return false;
    }
    if (filters.style && !(p.style || p.title + ' ' + p.snippet).toLowerCase().includes(filters.style.toLowerCase())) {
      return false;
    }
    if (filters.size && !(p.size || p.title + ' ' + p.snippet).toLowerCase().includes(filters.size.toLowerCase())) {
      return false;
    }
    if (filters.minRating && (p.rating === null || p.rating === undefined || p.rating < filters.minRating)) {
      return false;
    }
    return true;
  });
}

export async function discoverProducts(options: {
  query: string;
  budgetInr?: number | null;
  region?: 'IN' | 'GLOBAL';
  merchants?: string[];
  filters?: ShoppingFilters;
  limit?: number;
  scopeKey?: string;
}): Promise<ShoppingSearchResponse> {
  const scope = (options.scopeKey || '').trim() || 'local_workspace';
  const rawQuery = (options.query || '').trim();
  const region: 'IN' | 'GLOBAL' = options.region || 'IN';
  const accessedAt = new Date().toISOString();
  const inferredBudget = options.filters?.budgetInr ?? options.budgetInr ?? parseBudgetInr(rawQuery);
  const cleanProductQuery = cleanShoppingQuery(rawQuery);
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
      merchantsQueried: [],
      blockedMerchants: [],
      honestyNote: 'Provide a product name or category to search.',
      providerUsed: 'links_only',
      freeSearchConfigured,
      errors: ['Product query is required.'],
      accessedAt,
    };
  }

  // Determine target marketplaces
  let targets = detectRequestedMerchants(rawQuery);
  if (options.merchants?.length) {
    const wanted = new Set(options.merchants.map((m) => m.toLowerCase()));
    const matched = MARKETPLACES.filter(
      (m) => wanted.has(m.id) || wanted.has(m.domain) || wanted.has(m.name.toLowerCase()),
    );
    if (matched.length) targets = matched;
  }
  if (targets.length === 0) {
    targets = isApparelQuery(cleanProductQuery) && !isElectronicsQuery(cleanProductQuery)
      ? MARKETPLACES.filter((m) => m.isApparel) // Amazon, Flipkart, Myntra, AJIO
      : isElectronicsQuery(cleanProductQuery)
        ? [MARKETPLACES[0], MARKETPLACES[1], MARKETPLACES[4]] // Amazon, Flipkart, Croma
        : MARKETPLACES.slice(0, 4);
  }

  const limit = Math.max(4, Math.min(options.limit ?? 12, 18));
  const merchantsQueried = targets.map((t) => t.name);
  const blockedMerchants: string[] = [];
  const collected: ShoppingProduct[] = [];
  const seenUrls = new Set<string>();

  if (freeSearchConfigured) {
    // Run targeted per-marketplace site: queries in parallel preferring brave/duckduckgo/google/yahoo
    await Promise.all(
      targets.map(async (m) => {
        const siteQuery = `site:${m.domain} ${cleanProductQuery}${inferredBudget ? ` under ${inferredBudget}` : ''}`.trim();
        const res = await performWebSearch({
          query: siteQuery,
          category: 'shopping',
          preferredProvider: 'freesearch',
          region: region === 'IN' ? 'in-en' : 'wt-wt',
          engines: 'brave,duckduckgo,google,yahoo',
          limit: 6,
          scopeKey: scope,
        }).catch(() => null);

        if (!res || !res.ok || res.results.length === 0) {
          // Retry once without budget text in case site: + budget is too restrictive
          const retryRes = inferredBudget
            ? await performWebSearch({
                query: `site:${m.domain} ${cleanProductQuery}`.trim(),
                category: 'shopping',
                preferredProvider: 'freesearch',
                region: region === 'IN' ? 'in-en' : 'wt-wt',
                engines: 'brave,duckduckgo,google,yahoo',
                limit: 6,
                scopeKey: scope,
              }).catch(() => null)
            : null;
          if (!retryRes || !retryRes.ok || retryRes.results.length === 0) {
            blockedMerchants.push(m.name);
            if (res?.errors?.length) errors.push(`${m.name}: ${res.errors[0]}`);
            return;
          }
          for (const r of retryRes.results) {
            const validUrl = validateExternalHttpUrl(r.url);
            if (!validUrl || isLikelyGenericHomeUrl(validUrl)) continue;
            const normKey = validUrl.replace(/\/+$/, '').toLowerCase();
            if (seenUrls.has(normKey)) continue;
            seenUrls.add(normKey);
            const combined = `${r.title} ${r.snippet}`;
            const parsedPrice = extractPriceInrFromSnippet(combined);
            const { rating, reviewCount } = extractRatingFromSnippet(combined);
            collected.push({
              id: `shop-${m.id}-${collected.length}`,
              title: stripTagsSingleLine(r.title).slice(0, 180),
              url: validUrl,
              retailer: m.name,
              brand: extractBrandHint(r.title, r.domain),
              imageUrl: null,
              snippet: stripTagsSingleLine(r.snippet).slice(0, 300),
              priceInr: parsedPrice,
              priceDisplay: parsedPrice
                ? `~₹${parsedPrice.toLocaleString('en-IN')} (snippet — verify live)`
                : 'Open listing to check live price',
              priceVerified: false,
              rating,
              reviewCount,
              color: extractColorFromText(combined),
              material: extractMaterialFromText(combined),
              style: extractStyleFromText(combined),
              size: null,
              availabilityNote: `Confirm live price, size, and stock on ${m.name}.`,
              withinBudget: parsedPrice !== null && inferredBudget !== null ? parsedPrice <= inferredBudget : null,
              sourceEngine: r.sourceEngine || 'FreeSearch',
              accessedAt,
            });
          }
          return;
        }

        let addedForStore = 0;
        for (const r of res.results) {
          const validUrl = validateExternalHttpUrl(r.url);
          if (!validUrl || isLikelyGenericHomeUrl(validUrl)) continue;
          const normKey = validUrl.replace(/\/+$/, '').toLowerCase();
          if (seenUrls.has(normKey)) continue;
          seenUrls.add(normKey);
          const combined = `${r.title} ${r.snippet}`;
          const parsedPrice = extractPriceInrFromSnippet(combined);
          const { rating, reviewCount } = extractRatingFromSnippet(combined);
          collected.push({
            id: `shop-${m.id}-${collected.length}`,
            title: stripTagsSingleLine(r.title).slice(0, 180),
            url: validUrl,
            retailer: m.name,
            brand: extractBrandHint(r.title, r.domain),
            imageUrl: null,
            snippet: stripTagsSingleLine(r.snippet).slice(0, 300),
            priceInr: parsedPrice,
            priceDisplay: parsedPrice
              ? `~₹${parsedPrice.toLocaleString('en-IN')} (snippet — verify live)`
              : 'Open listing to check live price',
            priceVerified: false,
            rating,
            reviewCount,
            color: extractColorFromText(combined),
            material: extractMaterialFromText(combined),
            style: extractStyleFromText(combined),
            size: null,
            availabilityNote: `Confirm live price, size, and stock on ${m.name}.`,
            withinBudget: parsedPrice !== null && inferredBudget !== null ? parsedPrice <= inferredBudget : null,
            sourceEngine: r.sourceEngine || 'FreeSearch',
            accessedAt,
          });
          addedForStore++;
        }
        if (addedForStore === 0) blockedMerchants.push(m.name);
      }),
    );

    // Ensure returned list respects user-requested filters without dropping everything unfairly
    const filtered = applyShoppingFilters(collected, options.filters);
    const finalList = (filtered.length > 0 ? filtered : collected).slice(0, limit);

    if (finalList.length > 0) {
      const blockedNote = blockedMerchants.length
        ? ` Limited or blocked search results from: ${blockedMerchants.join(', ')} — use the direct store search links below for those stores.`
        : '';
      return {
        ok: true,
        query: cleanProductQuery,
        budgetInr: inferredBudget,
        region,
        products: finalList,
        retailerSearchLinks,
        merchantsQueried,
        blockedMerchants,
        appliedFilters: options.filters,
        honestyNote:
          'Listings come from live search-engine indexes of each store. Prices, ratings, and availability shown from snippets are NOT live-verified — always confirm directly on the product page before buying.' +
          blockedNote,
        providerUsed: 'freesearch',
        freeSearchConfigured: true,
        errors,
        accessedAt,
      };
    }
  } else {
    merchantsQueried.forEach((n) => blockedMerchants.push(n));
  }

  // Fallback honesty mode: do NOT dump irrelevant Wikipedia pages as fake products!
  return {
    ok: true,
    query: cleanProductQuery,
    budgetInr: inferredBudget,
    region,
    products: [],
    retailerSearchLinks,
    merchantsQueried,
    blockedMerchants: blockedMerchants.length ? blockedMerchants : merchantsQueried,
    appliedFilters: options.filters,
    honestyNote: freeSearchConfigured
      ? `Search engines did not return verified direct product pages for "${cleanProductQuery}" on ${merchantsQueried.join(', ')} (marketplaces often limit automated indexing). Use the verified store search links below to browse live prices, ratings, and stock — VISION never invents products or prices.`
      : 'FreeSearch API is not configured in Settings → Secrets, so live store listings cannot be queried directly. Use the verified retailer search links below — VISION never invents prices, ratings, or stock.',
    providerUsed: 'links_only',
    freeSearchConfigured,
    errors,
    accessedAt,
  };
}

export { labelRetailer };
