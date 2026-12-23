/**
 * Source Verification & Evidence Quality Analyzer.
 *
 * Cross-checks a bundle of retrieved citations, papers, and news items to report:
 * - Domain diversity and credibility breakdown
 * - Preprint vs peer-reviewed ratio
 * - Opinion / editorial / unverified / developing news presence
 * - Date freshness warnings
 * - Honest overall confidence rating (`high` | `moderate` | `low` | `insufficient`)
 */

import type {
  AcademicPaper,
  NewsIntelItem,
  ResearchCitation,
  SourceCredibilityTier,
  SourceVerificationResult,
} from './researchTypes.ts';
import { extractDomain } from './security.ts';

export function verifyEvidenceBundle(input: {
  citations: ResearchCitation[];
  papers?: AcademicPaper[];
  news?: NewsIntelItem[];
  question?: string;
}): SourceVerificationResult {
  const citations = input.citations || [];
  const papers = input.papers || [];
  const news = input.news || [];
  const domains = new Set(citations.map((c) => extractDomain(c.url)));
  const credibilityBreakdown: Partial<Record<SourceCredibilityTier, number>> = {};

  for (const c of citations) {
    credibilityBreakdown[c.credibility] = (credibilityBreakdown[c.credibility] || 0) + 1;
  }

  const peerReviewedCount = papers.filter((p) => p.peerReviewed).length;
  const preprintCount = papers.filter((p) => p.publicationType === 'preprint').length;
  const opinionCount = news.filter((n) => n.classification === 'opinion' || n.classification === 'editorial').length;
  const developingCount = news.filter(
    (n) => n.classification === 'breaking' || n.classification === 'developing' || n.classification === 'unverified',
  ).length;

  const twoYearsAgoMs = Date.now() - 2 * 365 * 24 * 3_600_000;
  const staleCount = citations.filter((c) => {
    if (!c.publishedAt) return false;
    const ts = Date.parse(c.publishedAt);
    return Number.isFinite(ts) && ts < twoYearsAgoMs;
  }).length;

  const warnings: string[] = [];
  const notes: string[] = [];

  if (citations.length === 0) {
    return {
      overallConfidence: 'insufficient',
      sourceCount: 0,
      uniqueDomains: 0,
      credibilityBreakdown,
      peerReviewedCount,
      preprintCount,
      opinionCount,
      developingCount,
      staleCount,
      warnings: ['No external sources were retrieved to verify this topic.'],
      notes: [],
    };
  }

  if (domains.size < 2 && citations.length > 0) {
    warnings.push('Only a single domain/source was retrieved; cross-check with independent sources before concluding.');
  } else {
    notes.push(`Cross-checked across ${domains.size} independent domain(s).`);
  }

  if (preprintCount > 0 && peerReviewedCount > 0) {
    warnings.push(
      `Academic evidence mixes ${peerReviewedCount} peer-reviewed work(s) with ${preprintCount} preprint(s); preprint findings are preliminary.`,
    );
  } else if (preprintCount > 0) {
    warnings.push(`All ${preprintCount} academic paper(s) retrieved are preprints (not peer-reviewed).`);
  } else if (peerReviewedCount > 0) {
    notes.push(`Includes ${peerReviewedCount} peer-reviewed scholarly record(s).`);
  }

  if (opinionCount > 0) {
    warnings.push(`${opinionCount} news item(s) are classified as opinion or editorial commentary rather than factual reporting.`);
  }
  if (developingCount > 0) {
    warnings.push(`${developingCount} news item(s) are breaking, developing, or unverified — details may evolve.`);
  }

  const timeSensitive = /\b(latest|today|current|2025|2026|now|recent|breaking|price|new)\b/i.test(input.question || '');
  if (timeSensitive && staleCount > 0) {
    warnings.push(`${staleCount} retrieved source(s) are over two years old for a potentially time-sensitive question.`);
  }

  const highAuthorityCount =
    (credibilityBreakdown.primary_academic || 0) +
    (credibilityBreakdown.official_docs || 0) +
    (credibilityBreakdown.established_media || 0);

  let overallConfidence: SourceVerificationResult['overallConfidence'];
  if (domains.size >= 3 && highAuthorityCount >= 2 && preprintCount === 0 && opinionCount === 0) {
    overallConfidence = 'high';
  } else if (domains.size >= 2 && (highAuthorityCount >= 1 || peerReviewedCount >= 1)) {
    overallConfidence = 'moderate';
  } else if (citations.length >= 1) {
    overallConfidence = 'low';
  } else {
    overallConfidence = 'insufficient';
  }

  return {
    overallConfidence,
    sourceCount: citations.length,
    uniqueDomains: domains.size,
    credibilityBreakdown,
    peerReviewedCount,
    preprintCount,
    opinionCount,
    developingCount,
    staleCount,
    warnings,
    notes,
  };
}
