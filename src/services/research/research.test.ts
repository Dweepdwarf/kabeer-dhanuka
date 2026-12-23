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
  parseNewsRssXml,
} from './newsIntelligenceService.ts';
import {
  classifyPublicationType,
  parseArxivAtomXml,
} from './academicResearchService.ts';
import { formatCitation } from './researchVaultStore.ts';
import {
  cleanTextForSpokenResearch,
  mapResearchMoodToEmotion,
  parseResearchVoiceCommand,
} from './researchVoiceHelper.ts';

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
  assert.equal(validateExternalHttpUrl('http://[::ffff:127.0.0.1]/secret'), null);
  assert.equal(validateExternalHttpUrl('javascript:alert(1)'), null);
  assert.equal(validateExternalHttpUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(validateExternalHttpUrl('file:///etc/passwd'), null);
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

test('news RSS parser & clustering groups duplicate event coverage and classifies opinion/breaking', () => {
  const xml = `
    <rss><channel>
      <item>
        <title>ISRO launches new earth observation satellite successfully - The Hindu</title>
        <link>https://www.thehindu.com/sci-tech/isro-launch</link>
        <pubDate>${new Date().toUTCString()}</pubDate>
        <source>The Hindu</source>
        <description>Breaking coverage of ISRO orbital launch from Sriharikota.</description>
      </item>
      <item>
        <title>ISRO launches new earth observation satellite successfully</title>
        <link>https://indianexpress.com/article/isro-launch</link>
        <pubDate>${new Date().toUTCString()}</pubDate>
        <description>Independent confirmation of the orbital launch.</description>
      </item>
      <item>
        <title>Opinion: Why regional space cooperation matters in South Asia</title>
        <link>https://www.thehindu.com/opinion/space</link>
        <pubDate>${new Date(Date.now() - 86_400_000 * 3).toUTCString()}</pubDate>
        <description>Editorial perspective on space policy.</description>
      </item>
    </channel></rss>`;
  const items = parseNewsRssXml(xml, 'Feed', 'india', 10);
  assert.equal(items.length, 3);
  const clustered = clusterDuplicateStories(items);
  assert.equal(clustered.length, 2);
  const launch = clustered.find((c) => c.title.includes('ISRO'));
  assert.ok(launch);
  assert.equal(launch.clusterSize, 2);
  assert.equal(launch.relatedStories.length, 1);
  const opinion = clustered.find((c) => c.title.includes('Opinion:'));
  assert.ok(opinion);
  assert.equal(opinion.classification, 'opinion');
  assert.equal(classifyReportType('Breaking: Flood alert in Assam', '', new Date().toISOString(), 1), 'breaking');
});

test('academic parser NEVER labels arXiv preprints as peer-reviewed', () => {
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

  const pr = classifyPublicationType({ source: 'openalex', rawType: 'journal-article', title: 'Study' });
  assert.equal(pr.peerReviewed, true);
  assert.equal(pr.publicationType, 'peer_reviewed');
  const meta = classifyPublicationType({ source: 'pubmed', rawType: 'meta-analysis', title: 'Meta-analysis of sleep' });
  assert.equal(meta.publicationType, 'meta_analysis');
  assert.equal(meta.peerReviewed, true);
});

test('citation exporter preserves grounded DOI and omits missing DOI cleanly', () => {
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
  const noDoi = formatCitation({ ...base, doi: null }, 'bibtex');
  assert.ok(!noDoi.includes('doi ='));
  assert.ok(noDoi.includes('url = {https://example.org/paper}'));
});

test('voice research command parser handles web, news (Assam), academic, compare, and page reading', () => {
  assert.deepEqual(parseResearchVoiceCommand('Search the web for quantum batteries'), {
    kind: 'web_search',
    query: 'quantum batteries',
  });
  assert.deepEqual(parseResearchVoiceCommand('Latest news from Assam'), {
    kind: 'news',
    category: 'assam',
  });
  assert.deepEqual(parseResearchVoiceCommand('Find academic papers on sleep memory consolidation'), {
    kind: 'academic',
    query: 'sleep memory consolidation',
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
