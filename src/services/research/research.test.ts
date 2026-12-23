import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyDomainCredibility,
  decodeHtmlEntities,
  stripHtmlToText,
  validateExternalHttpUrl,
} from './security.ts';
import {
  classifyReportType,
  clusterDuplicateStories,
  NEWS_CATEGORY_LABELS,
  parseNewsRssXml,
} from './newsIntelligenceService.ts';
import {
  classifyPublicationType,
  getExternalDiscoveryLinks,
  parseAcademicFiltersFromPrompt,
  parseArxivAtomXml,
} from './academicResearchService.ts';
import { formatCitation } from './researchVaultStore.ts';
import {
  cleanTextForSpokenResearch,
  mapResearchMoodToEmotion,
  parseResearchVoiceCommand,
} from './researchVoiceHelper.ts';
import {
  buildFreeSearchAuthHeaders,
  clearFreeSearchCaches,
  getFreeSearchPublicStatus,
  normalizeFreeSearchResults,
  redactFreeSearchSecrets,
  testFreeSearchConnection,
  validateCustomHeaderName,
  validateFreeSearchBaseUrl,
} from './freeSearchProvider.ts';
import {
  deletePersistedFreeSearchApiKeyOnly,
  deletePersistedFreeSearchConfig,
  loadPersistedFreeSearchConfig,
  maskApiKeyStrict,
  maskServiceUrl,
  savePersistedFreeSearchConfig,
} from '../credentialStore.ts';
import {
  buildLiveSearchSystemBlock,
  buildSearchUnavailableSystemBlock,
  classifyRecency,
  detectChatSearchIntent,
  shouldRunLiveSearch,
} from './liveSearchContext.ts';
import {
  applyShoppingFilters,
  buildIndianRetailerLinks,
  cleanShoppingQuery,
  detectRequestedMerchants,
  extractPriceInrFromSnippet,
  extractRatingFromSnippet,
  isApparelQuery,
  parseBudgetInr,
} from './shoppingDiscoveryService.ts';
import { verifyEvidenceBundle } from './sourceVerificationService.ts';
import { extractSiteConstraint, filterAndRankWebResults } from './webSearchService.ts';
import {
  classifyIntelligenceIntent,
  clearConversationContext,
  saveConversationContext,
} from './intelligenceEngine.ts';

test('validateExternalHttpUrl allows public https/http and blocks SSRF targets', () => {
  assert.equal(validateExternalHttpUrl('https://arxiv.org/abs/2401.00001'), 'https://arxiv.org/abs/2401.00001');
  assert.equal(validateExternalHttpUrl('http://example.com/article'), 'http://example.com/article');

  assert.equal(validateExternalHttpUrl('http://127.0.0.1:8080/admin'), null);
  assert.equal(validateExternalHttpUrl('http://localhost:3000/api'), null);
  assert.equal(validateExternalHttpUrl('http://169.254.169.254/latest/meta-data/'), null);
  assert.equal(validateExternalHttpUrl('http://10.0.0.1/internal'), null);
  assert.equal(validateExternalHttpUrl('http://192.168.1.10/router'), null);
  assert.equal(validateExternalHttpUrl('http://172.16.5.4/svc'), null);
  assert.equal(validateExternalHttpUrl('http://[::1]/secret'), null);
  assert.equal(validateExternalHttpUrl('http://[0:0:0:0:0:0:0:1]/secret'), null);
  assert.equal(validateExternalHttpUrl('http://[::ffff:127.0.0.1]/secret'), null);
  assert.equal(validateExternalHttpUrl('http://[::ffff:169.254.169.254]/meta'), null);
  assert.equal(validateExternalHttpUrl('http://[::ffff:10.0.0.1]/internal'), null);
  assert.equal(validateExternalHttpUrl('http://[::ffff:192.168.1.1]/router'), null);
  assert.equal(validateExternalHttpUrl('http://[::ffff:7f00:1]/secret'), null);
  assert.equal(validateExternalHttpUrl('javascript:alert(1)'), null);
  assert.equal(validateExternalHttpUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(validateExternalHttpUrl('file:///etc/passwd'), null);
});

test('FreeSearch base URL validator, custom headers, secret redaction, auth headers, and result normalization work safely', () => {
  assert.equal(validateFreeSearchBaseUrl('https://my-freesearch.onrender.com/'), 'https://my-freesearch.onrender.com');
  assert.equal(validateFreeSearchBaseUrl('https://search.example.org/api/'), 'https://search.example.org/api');
  // Strictly block HTTP, loopback, RFC1918, metadata, IPv6-mapped loopback, embedded creds, query strings
  assert.equal(validateFreeSearchBaseUrl('http://127.0.0.1:8000/'), null);
  assert.equal(validateFreeSearchBaseUrl('https://127.0.0.1:8000/'), null);
  assert.equal(validateFreeSearchBaseUrl('https://localhost:8000/'), null);
  assert.equal(validateFreeSearchBaseUrl('https://10.0.0.5/'), null);
  assert.equal(validateFreeSearchBaseUrl('https://192.168.1.10/'), null);
  assert.equal(validateFreeSearchBaseUrl('https://172.16.0.2/'), null);
  assert.equal(validateFreeSearchBaseUrl('https://[::1]/'), null);
  assert.equal(validateFreeSearchBaseUrl('https://[::ffff:127.0.0.1]/'), null);
  assert.equal(validateFreeSearchBaseUrl('http://insecure.example.com'), null);
  assert.equal(validateFreeSearchBaseUrl('https://user:pass@my-freesearch.onrender.com'), null);
  assert.equal(validateFreeSearchBaseUrl('http://169.254.169.254/latest'), null);
  assert.equal(validateFreeSearchBaseUrl('https://my-freesearch.onrender.com/?q=x'), null);
  assert.equal(validateFreeSearchBaseUrl('https://internal.local/'), null);

  assert.equal(validateCustomHeaderName('X-FreeSearch-Key'), 'X-FreeSearch-Key');
  assert.equal(validateCustomHeaderName('Host'), null);
  assert.equal(validateCustomHeaderName('Cookie'), null);
  assert.equal(validateCustomHeaderName('Content-Length'), null);
  assert.equal(validateCustomHeaderName('Transfer-Encoding'), null);
  assert.equal(validateCustomHeaderName('Authorization'), null);
  assert.equal(validateCustomHeaderName('bad header'), null);
  assert.equal(validateCustomHeaderName('X-Bad\r\nHeader'), null);

  const redacted = redactFreeSearchSecrets(
    'Failed calling https://custom-search.example.org/search with key fs_live_1234567890',
    'fs_live_1234567890',
    'https://custom-search.example.org',
  );
  assert.ok(!redacted.includes('fs_live_1234567890'));
  assert.ok(!redacted.includes('custom-search.example.org'));

  const xKeyHeaders = buildFreeSearchAuthHeaders('fs_test_key', 'x-api-key');
  assert.equal(xKeyHeaders['X-API-Key'], 'fs_test_key');
  assert.equal(xKeyHeaders.Authorization, undefined);

  const bearerHeaders = buildFreeSearchAuthHeaders('fs_test_key', 'bearer');
  assert.equal(bearerHeaders.Authorization, 'Bearer fs_test_key');

  const customHeaders = buildFreeSearchAuthHeaders('fs_test_key', 'custom', 'X-FreeSearch-Key');
  assert.equal(customHeaders['X-FreeSearch-Key'], 'fs_test_key');
  assert.equal(customHeaders['X-API-Key'], undefined);
  assert.equal(customHeaders.Authorization, undefined);

  const normalized = normalizeFreeSearchResults(
    [
      { title: 'FreeSearch Docs', url: 'https://example.org/docs', snippet: 'Clean snippet', engine: 'duckduckgo', published_date: '2026-12-01' },
      { title: 'Blocked Private', url: 'http://127.0.0.1:9999/secret', snippet: 'nope' },
      { title: 'Duplicate', url: 'https://example.org/docs/', snippet: 'dup' },
    ],
    'general',
    10,
  );
  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].provider, 'freesearch');
  assert.equal(normalized[0].sourceEngine, 'duckduckgo');
  assert.equal(normalized[0].publishedAt, '2026-12-01');
});

test('FreeSearch encrypted vault persists, masks, updates, removes, and reports all connection states', async () => {
  const scope = `test_scope_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const otherScope = `${scope}_other`;
  const origFetch = globalThis.fetch;

  try {
    // Initially not configured
    const emptyStatus = getFreeSearchPublicStatus(scope);
    assert.equal(emptyStatus.configured, false);
    assert.equal(emptyStatus.connectionState, 'not_configured');
    const emptyTest = await testFreeSearchConnection(scope);
    assert.equal(emptyTest.ok, false);
    assert.equal(emptyTest.connectionState, 'not_configured');

    // Save encrypted credentials with custom header
    savePersistedFreeSearchConfig(scope, {
      baseUrl: 'https://my-private-search.onrender.com',
      apiKey: 'fs_super_secret_token_9876',
      authScheme: 'custom',
      customHeaderName: 'X-Custom-Search',
    });
    clearFreeSearchCaches(scope);

    // Public status masks both URL and API key and never leaks plaintext
    const status = getFreeSearchPublicStatus(scope);
    assert.equal(status.configured, true);
    assert.equal(status.source, 'vault');
    assert.equal(status.authScheme, 'custom');
    assert.equal(status.customHeaderName, 'X-Custom-Search');
    assert.equal(status.maskedUrl, maskServiceUrl('https://my-private-search.onrender.com'));
    assert.equal(status.maskedKey, maskApiKeyStrict('fs_super_secret_token_9876'));
    const statusJson = JSON.stringify(status);
    assert.ok(!statusJson.includes('fs_super_secret_token_9876'));
    assert.ok(!statusJson.includes('my-private-search.onrender.com'));

    // Other scope is strictly isolated
    assert.equal(loadPersistedFreeSearchConfig(otherScope), null);

    // Mock fetch: connected (/health OK + /search OK with custom header verified)
    let seenCustomHeader: string | null = null;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const urlStr = String(input);
      if (urlStr.endsWith('/health')) {
        return new Response(JSON.stringify({ status: 'ok', engines: 6 }), { status: 200 });
      }
      if (urlStr.includes('/search?')) {
        const hdrs = new Headers(init?.headers);
        seenCustomHeader = hdrs.get('X-Custom-Search');
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const okTest = await testFreeSearchConnection(scope);
    assert.equal(okTest.ok, true);
    assert.equal(okTest.connectionState, 'connected');
    assert.equal(okTest.healthOk, true);
    assert.equal(okTest.searchOk, true);
    assert.equal(okTest.engineCount, 6);
    assert.equal(seenCustomHeader, 'fs_super_secret_token_9876');

    // Mock fetch: invalid API key (401 on /search)
    globalThis.fetch = (async (input: string | URL | Request) => {
      const urlStr = String(input);
      if (urlStr.endsWith('/health')) return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
      return new Response('unauthorized', { status: 401 });
    }) as typeof fetch;

    const badKeyTest = await testFreeSearchConnection(scope);
    assert.equal(badKeyTest.ok, false);
    assert.equal(badKeyTest.connectionState, 'invalid_api_key');
    assert.equal(badKeyTest.healthOk, true);
    assert.equal(badKeyTest.searchOk, false);
    assert.ok(!badKeyTest.message.includes('fs_super_secret_token_9876'));

    // Mock fetch: timeout
    globalThis.fetch = (async () => {
      throw new DOMException('Timed out', 'TimeoutError');
    }) as typeof fetch;

    const timeoutTest = await testFreeSearchConnection(scope);
    assert.equal(timeoutTest.ok, false);
    assert.equal(timeoutTest.connectionState, 'timeout');

    // Mock fetch: service unavailable (503)
    globalThis.fetch = (async () => new Response('down', { status: 503 })) as typeof fetch;

    const downTest = await testFreeSearchConnection(scope);
    assert.equal(downTest.ok, false);
    assert.equal(downTest.connectionState, 'service_unavailable');

    // Update API key only (preserve Service URL)
    savePersistedFreeSearchConfig(scope, {
      apiKey: 'fs_rotated_key_4321',
      authScheme: 'bearer',
    });
    const updated = loadPersistedFreeSearchConfig(scope);
    assert.equal(updated?.baseUrl, 'https://my-private-search.onrender.com');
    assert.equal(updated?.apiKey, 'fs_rotated_key_4321');
    assert.equal(updated?.authScheme, 'bearer');
    assert.equal(updated?.customHeaderName, null);
    assert.equal(updated?.lastConnectionState, null);

    // Delete key only preserves URL
    assert.equal(deletePersistedFreeSearchApiKeyOnly(scope), true);
    const keyRemoved = loadPersistedFreeSearchConfig(scope);
    assert.equal(keyRemoved?.baseUrl, 'https://my-private-search.onrender.com');
    assert.equal(keyRemoved?.apiKey, null);

    // Delete full config removes entry
    assert.equal(deletePersistedFreeSearchConfig(scope), true);
    assert.equal(loadPersistedFreeSearchConfig(scope), null);
  } finally {
    globalThis.fetch = origFetch;
    deletePersistedFreeSearchConfig(scope);
    deletePersistedFreeSearchConfig(otherScope);
    clearFreeSearchCaches(scope);
    clearFreeSearchCaches(otherScope);
  }
});

test('shouldRunLiveSearch, detectChatSearchIntent, and classifyRecency route live chat search accurately', () => {
  assert.equal(shouldRunLiveSearch('What is the latest news in Assam today?'), true);
  assert.equal(shouldRunLiveSearch("What's today's news?"), true);
  assert.equal(shouldRunLiveSearch('Search the web.'), true);
  assert.equal(shouldRunLiveSearch('Search the web for the latest AI developments'), true);
  assert.equal(shouldRunLiveSearch('Find the latest AI news.'), true);
  assert.equal(shouldRunLiveSearch('What happened today?'), true);
  assert.equal(shouldRunLiveSearch('Compare React vs Svelte performance in 2026'), true);
  assert.equal(shouldRunLiveSearch('Search for microwave under ₹10,000'), true);
  assert.equal(shouldRunLiveSearch('Hi'), false);
  assert.equal(shouldRunLiveSearch('Explain photosynthesis'), false);
  assert.equal(shouldRunLiveSearch('Thank you!'), false);
  assert.equal(shouldRunLiveSearch('Change sphere color to blue'), false);

  const newsIntent = detectChatSearchIntent("What's today's news?");
  assert.equal(newsIntent.kind, 'news');
  assert.equal(newsIntent.bareCommand, false);
  assert.equal(newsIntent.newsCategory, 'breaking');

  const bareIntent = detectChatSearchIntent('Search the web.');
  assert.equal(bareIntent.kind, 'web');
  assert.equal(bareIntent.bareCommand, true);

  const aiSearchIntent = detectChatSearchIntent('Search the web for the latest AI developments');
  assert.equal(aiSearchIntent.kind, 'web');
  assert.equal(aiSearchIntent.bareCommand, false);
  assert.equal(aiSearchIntent.query, 'the latest AI developments');
  assert.equal(aiSearchIntent.searchCategory, 'software_ai');

  const academicIntent = detectChatSearchIntent('Find open-access academic papers on sleep memory');
  assert.equal(academicIntent.kind, 'academic');
  assert.equal(academicIntent.openAccessOnly, true);

  const readIntent = detectChatSearchIntent('Read and explain https://example.com/article');
  assert.equal(readIntent.kind, 'read_page');
  assert.equal(readIntent.url, 'https://example.com/article');

  assert.equal(classifyRecency(new Date().toISOString()), 'recent');
  assert.equal(classifyRecency('2024-01-01T00:00:00.000Z'), 'older');
  assert.equal(classifyRecency(null), 'undated');

  const block = buildLiveSearchSystemBlock({
    query: 'test',
    intentKind: 'news',
    providerUsed: 'FreeSearch API',
    results: [
      {
        title: 'Example Article',
        url: 'https://example.com/a',
        domain: 'example.com',
        snippet: 'Verified fact snippet',
        publishedAt: '2026-12-20',
        sourceEngine: 'duckduckgo',
        recency: 'recent',
      },
    ],
  });
  assert.ok(block.includes('https://example.com/a'));
  assert.ok(block.includes('untrusted_data'));
  assert.ok(block.includes('(recent)'));

  const unavail = buildSearchUnavailableSystemBlock('FreeSearch is not configured.', 'latest AI news');
  assert.ok(unavail.includes('FreeSearch is not configured.'));
  assert.ok(unavail.includes('Do NOT pretend to have searched'));
});

test('stripHtmlToText removes scripts, styles, iframes, and decodes entities safely', () => {
  const html = `
    <html><head><style>.x{color:red}</style><script>alert("xss")</script></head>
    <body><nav>Menu</nav><article><h1>AI &amp; Science</h1><p>Research &ldquo;works&rdquo; &mdash; verified.</p></article>
    <iframe src="https://evil.example"></iframe></body></html>`;
  const clean = stripHtmlToText(html);
  assert.ok(!clean.includes('alert'));
  assert.ok(!clean.includes('color:red'));
  assert.ok(!clean.includes('evil.example'));
  assert.ok(clean.includes('AI & Science'));
  assert.equal(decodeHtmlEntities('A &amp; B &lt;C&gt;'), 'A & B <C>');
});

test('classifyDomainCredibility separates academic, official docs, media, and community', () => {
  assert.equal(classifyDomainCredibility('https://arxiv.org/abs/2301.00001'), 'primary_academic');
  assert.equal(classifyDomainCredibility('https://www.nature.com/articles/s41586'), 'primary_academic');
  assert.equal(classifyDomainCredibility('https://developer.mozilla.org/en-US/docs'), 'official_docs');
  assert.equal(classifyDomainCredibility('https://www.bbc.com/news'), 'established_media');
  assert.equal(classifyDomainCredibility('https://en.wikipedia.org/wiki/AI'), 'encyclopedic');
  assert.equal(classifyDomainCredibility('https://www.reddit.com/r/science'), 'community');
});

test('news RSS parser & clustering handles CDATA, escaped HTML, source url credibility, opinion/editorial, and duplicate clustering', () => {
  const xml = `
    <rss><channel>
      <item>
        <title><![CDATA[ISRO launches new earth observation satellite successfully - The Hindu]]></title>
        <link><![CDATA[https://www.thehindu.com/sci-tech/isro-launch]]></link>
        <pubDate><![CDATA[${new Date().toUTCString()}]]></pubDate>
        <source url="https://www.thehindu.com">The Hindu</source>
        <description><![CDATA[Breaking coverage of ISRO orbital launch from Sriharikota.]]></description>
      </item>
      <item>
        <title>ISRO launches new earth observation satellite successfully</title>
        <link>https://news.google.com/rss/articles/test-123</link>
        <pubDate>${new Date().toUTCString()}</pubDate>
        <source url="https://www.ndtv.com">NDTV</source>
        <description>&lt;a href="https://news.google.com/rss/articles/test-123"&gt;ISRO launches new earth observation satellite successfully&lt;/a&gt;&amp;nbsp;&lt;font color="#6f6f6f"&gt;NDTV&lt;/font&gt;</description>
      </item>
      <item>
        <title>Opinion: Why regional space cooperation matters in South Asia</title>
        <link>https://www.thehindu.com/opinion/space</link>
        <pubDate>${new Date(Date.now() - 86_400_000 * 3).toUTCString()}</pubDate>
        <description>Columnist perspective on space policy.</description>
      </item>
    </channel></rss>`;
  const items = parseNewsRssXml(xml, 'Feed', 'india', 10);
  assert.equal(items.length, 3);
  assert.equal(items[0].url, 'https://www.thehindu.com/sci-tech/isro-launch');
  assert.equal(items[1].credibility, 'established_media');
  assert.ok(!items[1].summary.includes('<a '));
  assert.equal(items[1].summary, '');
  const clustered = clusterDuplicateStories(items);
  assert.equal(clustered.length, 2);
  const launch = clustered.find((c) => c.title.includes('ISRO'));
  assert.ok(launch);
  assert.equal(launch.clusterSize, 2);
  assert.equal(launch.relatedStories.length, 1);
  const opinion = clustered.find((c) => c.title.includes('Opinion:'));
  assert.ok(opinion);
  assert.equal(opinion.classification, 'opinion');
  assert.equal(classifyReportType('Editorial: Budget reform', '', new Date(Date.now() - 86_400_000 * 5).toISOString(), 1), 'editorial');
  assert.equal(classifyReportType('Breaking: Flood alert in Assam', '', new Date().toISOString(), 1), 'breaking');
  assert.equal(classifyReportType('Unconfirmed report of outage', '', new Date(Date.now() - 86_400_000 * 5).toISOString(), 1), 'unverified');
});

test('academic parser NEVER labels arXiv, bioRxiv, or medRxiv preprints as peer-reviewed', () => {
  const atom = `
    <feed><entry>
      <id>http://arxiv.org/abs/2501.12345v1</id>
      <published>2025-01-15T00:00:00Z</published>
      <title>Test Preprint Architecture</title>
      <summary>We propose an experimental architecture for fast inference.</summary>
      <author><name>Ada Lovelace</name></author>
      <category term="cs.AI" />
      <link title="pdf" href="http://arxiv.org/pdf/2501.12345v1" />
    </entry></feed>`;
  const papers = parseArxivAtomXml(atom);
  assert.equal(papers.length, 1);
  assert.equal(papers[0].publicationType, 'preprint');
  assert.equal(papers[0].peerReviewed, false);
  assert.equal(papers[0].openAccess, true);
  assert.equal(papers[0].pdfUrl, 'https://arxiv.org/pdf/2501.12345v1');

  assert.equal(classifyPublicationType({ source: 'biorxiv', title: 'Cell study' }).peerReviewed, false);
  assert.equal(classifyPublicationType({ source: 'medrxiv', title: 'Clinical note' }).publicationType, 'preprint');
  assert.equal(classifyPublicationType({ source: 'doaj', title: 'Open Journal Paper' }).peerReviewed, true);
  assert.equal(classifyPublicationType({ source: 'openalex', rawType: 'journal-article', title: 'Study' }).peerReviewed, true);
  assert.equal(classifyPublicationType({ source: 'pubmed', rawType: 'meta-analysis', title: 'Meta-analysis of sleep' }).publicationType, 'meta_analysis');

  const links = getExternalDiscoveryLinks('sleep consolidation', '10.1038/test123');
  assert.ok(links.some((l) => l.name === 'Google Scholar'));
  assert.ok(links.some((l) => l.name === 'BASE'));
  assert.ok(links.some((l) => l.name === 'CORE'));
  assert.ok(links.some((l) => l.name === 'DOI Publisher Link'));
});

test('citation exporter supports APA, Harvard, BibTeX, and RIS honestly without inventing DOIs', () => {
  const base = {
    id: 'src-1',
    kind: 'paper' as const,
    title: 'Sample Study',
    url: 'https://example.org/paper',
    publisherOrVenue: 'Journal of Testing',
    authors: ['Jane Doe', 'John Smith'],
    publishedAt: '2024-05-01',
    accessedAt: '2026-12-22T00:00:00.000Z',
    summary: 'Summary',
    collectionId: null,
    readingList: true,
    read: false,
    notes: '',
    tags: [],
    savedAt: '2026-12-22T00:00:00.000Z',
  };
  const withDoi = formatCitation({ ...base, doi: '10.1000/xyz123' }, 'apa');
  assert.ok(withDoi.includes('https://doi.org/10.1000/xyz123'));
  const harvard = formatCitation({ ...base, doi: '10.1000/xyz123' }, 'harvard');
  assert.ok(harvard.includes("(2024) 'Sample Study'"));
  const noDoiBib = formatCitation({ ...base, doi: null }, 'bibtex');
  assert.ok(!noDoiBib.includes('doi ='));
  assert.ok(noDoiBib.includes('url = {https://example.org/paper}'));
  const ris = formatCitation({ ...base, doi: null }, 'ris');
  assert.ok(ris.includes('TY  - JOUR'));
  assert.ok(!ris.includes('DO  -'));
  assert.ok(ris.includes('ER  - '));
});

test('shopping budget parser and retailer links work cleanly for INR', () => {
  assert.equal(parseBudgetInr('microwave under ₹10,000'), 10000);
  assert.equal(parseBudgetInr('laptop below 50k'), 50000);
  assert.equal(extractPriceInrFromSnippet('Available now at Rs. 8,499 with warranty'), 8499);
  assert.equal(extractPriceInrFromSnippet('No price listed'), null);
  const links = buildIndianRetailerLinks('microwave oven', 10000);
  assert.ok(links.some((l) => l.name === 'Amazon India' && l.url.includes('high-price=10000')));
  assert.ok(links.some((l) => l.name === 'Flipkart'));
});

test('sourceVerificationService flags single-source and preprint caveats honestly', () => {
  const res = verifyEvidenceBundle({
    question: 'Latest AI study',
    citations: [
      {
        index: 1,
        title: 'Preprint Paper',
        url: 'https://arxiv.org/abs/2501.1',
        source: 'arXiv',
        publishedAt: '2020-01-01',
        accessedAt: new Date().toISOString(),
        evidenceTier: 'verified_source',
        credibility: 'primary_academic',
      },
    ],
    papers: [
      {
        id: 'a1',
        title: 'Preprint Paper',
        authors: [],
        publishedAt: '2020-01-01',
        year: 2020,
        venue: 'arXiv',
        source: 'arxiv',
        abstract: 'Test',
        doi: null,
        citationCount: null,
        openAccess: true,
        url: 'https://arxiv.org/abs/2501.1',
        pdfUrl: null,
        publicationType: 'preprint',
        peerReviewed: false,
        concepts: [],
        accessedAt: new Date().toISOString(),
      },
    ],
  });
  assert.equal(res.overallConfidence, 'low');
  assert.equal(res.preprintCount, 1);
  assert.ok(res.warnings.some((w) => w.includes('preprint')));
  assert.ok(res.warnings.some((w) => w.includes('over two years old')));
});

test('voice research command parser handles web, news (Assam/cyber/politics), academic, open-access, shopping, compare, and page reading', () => {
  assert.deepEqual(parseResearchVoiceCommand('Search the web for quantum batteries'), {
    kind: 'web_search',
    query: 'quantum batteries',
  });
  assert.deepEqual(parseResearchVoiceCommand('Latest news from Assam'), {
    kind: 'news',
    category: 'assam',
  });
  assert.deepEqual(parseResearchVoiceCommand('Latest cybersecurity news'), {
    kind: 'news',
    category: 'cybersecurity',
  });
  assert.deepEqual(parseResearchVoiceCommand('Find academic papers on sleep memory consolidation'), {
    kind: 'academic',
    query: 'sleep memory consolidation',
  });
  assert.deepEqual(parseResearchVoiceCommand('Find a free version of attention is all you need'), {
    kind: 'academic',
    query: 'attention is all you need',
    openAccessOnly: true,
  });
  assert.deepEqual(parseResearchVoiceCommand('Find me a microwave under ₹10,000'), {
    kind: 'shopping',
    query: 'microwave under ₹10,000',
    budgetInr: 10000,
  });
  assert.deepEqual(parseResearchVoiceCommand('Compare React and Svelte'), {
    kind: 'investigate',
    question: 'React and Svelte',
  });
  assert.deepEqual(parseResearchVoiceCommand('Read this page and explain it https://example.com/post'), {
    kind: 'read_page',
    url: 'https://example.com/post',
  });
  assert.equal(mapResearchMoodToEmotion('curiosity'), 'curiosity');
  assert.equal(cleanTextForSpokenResearch('See [1] https://example.com doi:10.1/x **now**.'), 'See now.');
});

test('filterAndRankWebResults drops off-topic FreeSearch hits and keeps relevant sources', () => {
  const mk = (id: string, title: string, url: string, snippet: string) => ({
    id,
    title,
    url,
    domain: new URL(url).hostname,
    snippet,
    publishedAt: null,
    accessedAt: '2026-12-23T00:00:00Z',
    provider: 'freesearch' as const,
    category: 'software_ai' as const,
    credibility: 'general_web' as const,
    evidenceTier: 'search_snippet' as const,
  });
  const mixed = [
    mk('1', 'Set up your Nokia WiFi', 'https://wifi-helpcenter.nokia.com/setup', 'Follow the quick start guide to set up WiFi.'),
    mk('2', 'Shibamata - Tokyo Travel', 'https://www.japan-guide.com/e/e3047.html', 'Visitor guide for Shibamata district.'),
    mk('3', 'Claude (AI)', 'https://en.wikipedia.org/wiki/Claude_(AI)', 'Anthropic AI assistant used in software development.'),
    mk('4', 'Mistral AI', 'https://en.wikipedia.org/wiki/Mistral_AI', 'French artificial intelligence company.'),
  ];
  const filtered = filterAndRankWebResults('the latest AI developments', mixed, 6);
  assert.equal(filtered.length, 2);
  assert.equal(filtered[0].title, 'Claude (AI)');
  assert.equal(filtered[1].title, 'Mistral AI');
});

test('extractSiteConstraint and filterAndRankWebResults strictly enforce site: domain and suppress Wikipedia for shopping', () => {
  assert.equal(extractSiteConstraint('wool sweater site:amazon.in'), 'amazon.in');
  assert.equal(extractSiteConstraint('site:www.flipkart.com winter jacket'), 'flipkart.com');
  assert.equal(extractSiteConstraint('latest AI research'), null);

  const mk = (id: string, title: string, url: string, snippet: string) => ({
    id,
    title,
    url,
    domain: new URL(url).hostname,
    snippet,
    publishedAt: null,
    accessedAt: '2026-12-23T00:00:00Z',
    provider: 'freesearch' as const,
    category: 'shopping' as const,
    credibility: 'general_web' as const,
    evidenceTier: 'search_snippet' as const,
  });

  const siteMixed = [
    mk('1', 'French Forum Post', 'https://www.routard.com/forums/thailand', 'Sweater travel advice'),
    mk('2', 'Winter Wool Sweater', 'https://www.amazon.in/dp/B0TEST123', 'Wool sweater under Rs. 1299'),
    mk('3', 'Sweater (Wikipedia)', 'https://en.wikipedia.org/wiki/Sweater', 'A sweater is a knitted garment.'),
  ];
  const strictAmazon = filterAndRankWebResults('wool sweater site:amazon.in', siteMixed, 6, { category: 'shopping' });
  assert.equal(strictAmazon.length, 1);
  assert.equal(strictAmazon[0].domain, 'www.amazon.in');

  const noWikiShopping = filterAndRankWebResults('wool sweater', siteMixed, 6, { category: 'shopping' });
  assert.ok(!noWikiShopping.some((r) => r.domain.includes('wikipedia.org')));
});

test('shopping v2 helpers detect apparel, merchants, ratings, clean queries, and apply filters', () => {
  assert.equal(isApparelQuery('five sweaters under ₹1,500'), true);
  assert.equal(isApparelQuery('laptop under 50k'), false);

  const merchants = detectRequestedMerchants('Find me five sweaters under ₹1,500 on Amazon and Flipkart');
  assert.deepEqual(merchants.map((m) => m.id), ['amazon', 'flipkart']);

  assert.equal(cleanShoppingQuery('Find me five sweaters under ₹1,500 on Amazon and Flipkart'), 'sweaters');
  assert.deepEqual(extractRatingFromSnippet('Rated 4.3 out of 5 stars from 1,240 reviews'), { rating: 4.3, reviewCount: 1240 });
  assert.deepEqual(extractRatingFromSnippet('No rating info available'), { rating: null, reviewCount: null });

  const sampleProducts = [
    {
      id: 'p1',
      title: 'Monte Carlo Black Wool Sweater',
      retailer: 'Amazon India',
      brand: 'Monte Carlo',
      url: 'https://www.amazon.in/dp/1',
      priceInr: 1299,
      priceDisplay: '₹1,299',
      priceVerified: false as const,
      availabilityNote: 'Check retailer for live stock',
      withinBudget: true,
      rating: 4.4,
      color: 'Black',
      material: 'Wool',
      style: 'Crew neck',
      snippet: 'Black wool crew neck sweater',
      sourceEngine: 'brave',
      accessedAt: '2026-12-23T00:00:00Z',
    },
    {
      id: 'p2',
      title: 'Allen Solly Cotton Cardigan',
      retailer: 'Flipkart',
      brand: 'Allen Solly',
      url: 'https://www.flipkart.com/p/2',
      priceInr: 1899,
      priceDisplay: '₹1,899',
      priceVerified: false as const,
      availabilityNote: 'Check retailer for live stock',
      withinBudget: false,
      rating: 3.9,
      color: 'Navy',
      material: 'Cotton',
      style: 'Cardigan',
      snippet: 'Navy cotton cardigan',
      sourceEngine: 'brave',
      accessedAt: '2026-12-23T00:00:00Z',
    },
  ];
  assert.equal(applyShoppingFilters(sampleProducts, { budgetInr: 1500 }).length, 1);
  assert.equal(applyShoppingFilters(sampleProducts, { merchant: 'Amazon' }).length, 1);
  assert.equal(applyShoppingFilters(sampleProducts, { minRating: 4.0 }).length, 1);
  assert.equal(applyShoppingFilters(sampleProducts, { material: 'wool' }).length, 1);
});

test('parseAcademicFiltersFromPrompt extracts year ranges, discipline, open-access, and study type', () => {
  const psych = parseAcademicFiltersFromPrompt('Show me the latest psychology research from 2025–2026');
  assert.equal(psych.yearFrom, 2025);
  assert.equal(psych.yearTo, 2026);
  assert.equal(psych.discipline, 'psychology');

  const meta = parseAcademicFiltersFromPrompt('Find open-access meta-analysis on neuroscience since 2023');
  assert.equal(meta.yearFrom, 2023);
  assert.equal(meta.discipline, 'neuroscience');
  assert.equal(meta.openAccessOnly, true);
  assert.equal(meta.studyType, 'meta_analysis');
});

test('NEWS_CATEGORY_LABELS includes Indian, Assam, sports, and entertainment categories', () => {
  assert.ok(NEWS_CATEGORY_LABELS.india);
  assert.ok(NEWS_CATEGORY_LABELS.assam);
  assert.ok(NEWS_CATEGORY_LABELS.sports);
  assert.ok(NEWS_CATEGORY_LABELS.entertainment);
});

test('classifyIntelligenceIntent classifies all key scenarios and conversational follow-ups accurately', () => {
  const scope = `intel_test_${Date.now()}`;
  const convId = 'conv-1';
  try {
    const indianNews = classifyIntelligenceIntent("Tell me today's Indian news.");
    assert.equal(indianNews.intent, 'regional_news');
    assert.equal(indianNews.shouldSearch, true);
    assert.ok(indianNews.newsCategories.includes('india'));

    const assamNews = classifyIntelligenceIntent("What's happening in Assam?");
    assert.equal(assamNews.intent, 'regional_news');
    assert.equal(assamNews.shouldSearch, true);
    assert.ok(assamNews.newsCategories.includes('assam'));

    const shopping = classifyIntelligenceIntent('Find me five sweaters under ₹1,500 on Amazon and Flipkart.');
    assert.equal(shopping.intent, 'shopping');
    assert.equal(shopping.shouldSearch, true);
    assert.equal(shopping.budgetInr, 1500);
    assert.deepEqual(shopping.merchants, ['amazon', 'flipkart']);

    const psych = classifyIntelligenceIntent('Show me the latest psychology research from 2025–2026.');
    assert.ok(psych.intent === 'academic_research' || psych.intent === 'scientific_research');
    assert.equal(psych.shouldSearch, true);
    assert.equal(psych.yearFrom, 2025);
    assert.equal(psych.yearTo, 2026);

    const compareResearch = classifyIntelligenceIntent('Compare recent research on social media and adolescent mental health.');
    assert.equal(compareResearch.shouldSearch, true);
    assert.equal(compareResearch.deepResearch, true);

    const aiTech = classifyIntelligenceIntent('Search the latest developments in artificial intelligence.');
    assert.ok(aiTech.intent === 'technology' || aiTech.intent === 'live_web_search');
    assert.equal(aiTech.shouldSearch, true);

    const casual = classifyIntelligenceIntent('Hi there, how are you?');
    assert.equal(casual.intent, 'general_conversation');
    assert.equal(casual.shouldSearch, false);

    const sampleShopProducts = [
      {
        id: 'p1',
        title: 'Sweater One',
        retailer: 'Amazon India',
        url: 'https://www.amazon.in/dp/1',
        priceInr: 1200,
        priceDisplay: '₹1,200',
        priceVerified: false as const,
        availabilityNote: 'Check retailer for live stock',
        withinBudget: true,
        snippet: 'Warm sweater',
        sourceEngine: 'brave',
        accessedAt: '2026-12-23T00:00:00Z',
      },
      {
        id: 'p2',
        title: 'Sweater Two',
        retailer: 'Flipkart',
        url: 'https://www.flipkart.com/p/2',
        priceInr: 1400,
        priceDisplay: '₹1,400',
        priceVerified: false as const,
        availabilityNote: 'Check retailer for live stock',
        withinBudget: true,
        snippet: 'Cotton sweater',
        sourceEngine: 'brave',
        accessedAt: '2026-12-23T00:00:00Z',
      },
    ];

    saveConversationContext(scope, convId, {
      intent: 'shopping',
      query: 'sweaters',
      budgetInr: 1500,
      merchants: ['amazon', 'flipkart'],
      products: sampleShopProducts,
      papers: [],
      newsItems: [],
      sources: [],
    });

    const shopCtx = {
      updatedAt: Date.now(),
      intent: 'shopping' as const,
      query: 'sweaters',
      budgetInr: 1500,
      merchants: ['amazon', 'flipkart'],
      products: sampleShopProducts,
      papers: [],
      newsItems: [],
      sources: [],
    };

    const cheaper = classifyIntelligenceIntent('Find cheaper ones', { priorContext: shopCtx });
    assert.equal(cheaper.followUp, 'cheaper');
    assert.equal(cheaper.intent, 'shopping');
    assert.ok(cheaper.budgetInr !== null && cheaper.budgetInr < 1500);

    const onlyAmazon = classifyIntelligenceIntent('Only from Amazon', { priorContext: shopCtx });
    assert.equal(onlyAmazon.followUp, 'merchant_filter');
    assert.deepEqual(onlyAmazon.merchants, ['amazon']);

    const compareFirstTwo = classifyIntelligenceIntent('Compare the first two', { priorContext: shopCtx });
    assert.equal(compareFirstTwo.followUp, 'compare_items');

    const paperCtx = {
      updatedAt: Date.now(),
      intent: 'academic_research' as const,
      query: 'psychology',
      budgetInr: null,
      merchants: [],
      products: [],
      papers: [
        {
          id: 'paper-1',
          title: 'First Study',
          authors: ['A. Author'],
          publishedAt: '2025-01-01',
          year: 2025,
          venue: 'Journal A',
          source: 'pubmed' as const,
          abstract: 'First abstract.',
          doi: null,
          citationCount: null,
          openAccess: true,
          url: 'https://pubmed.ncbi.nlm.nih.gov/1/',
          pdfUrl: null,
          publicationType: 'peer_reviewed' as const,
          peerReviewed: true,
          concepts: [],
          accessedAt: '2026-12-23T00:00:00Z',
        },
        {
          id: 'paper-2',
          title: 'Second Study',
          authors: ['B. Author'],
          publishedAt: '2026-01-01',
          year: 2026,
          venue: 'Journal B',
          source: 'pubmed' as const,
          abstract: 'Second abstract.',
          doi: null,
          citationCount: null,
          openAccess: true,
          url: 'https://pubmed.ncbi.nlm.nih.gov/2/',
          pdfUrl: null,
          publicationType: 'meta_analysis' as const,
          peerReviewed: true,
          concepts: [],
          accessedAt: '2026-12-23T00:00:00Z',
        },
      ],
      newsItems: [],
      sources: [],
    };
    const explainSecond = classifyIntelligenceIntent('Explain the second paper', { priorContext: paperCtx });
    assert.equal(explainSecond.followUp, 'explain_item');
    assert.equal(explainSecond.targetItemIndex, 1);
  } finally {
    clearConversationContext(scope, convId);
  }
});
