/**
 * Shared types for JARVIS Global Search & Intelligence Engine.
 * Primary provider: hosted FreeSearch API (Render) + free open public APIs fallback.
 */

export type SearchCategory =
  | 'general'
  | 'technology'
  | 'science'
  | 'education'
  | 'psychology'
  | 'world_affairs'
  | 'business'
  | 'health'
  | 'software_ai'
  | 'current_events'
  | 'tutorials'
  | 'shopping';

export type SearchProviderId = 'auto' | 'freesearch' | 'public';

export type FreeSearchAuthScheme = 'x-api-key' | 'bearer' | 'custom';

export type FreeSearchConnectionState =
  | 'connected'
  | 'invalid_api_key'
  | 'invalid_url'
  | 'service_unavailable'
  | 'timeout'
  | 'not_configured';

export type FreeSearchErrorCode =
  | 'unconfigured'
  | 'auth_failed'
  | 'timeout'
  | 'rate_limited'
  | 'service_unavailable'
  | 'no_results'
  | 'invalid_response'
  | 'network_error';

export type EvidenceTier =
  | 'verified_source'
  | 'search_snippet'
  | 'ai_interpretation'
  | 'unverified'
  | 'conflicting';

export type SourceCredibilityTier =
  | 'primary_academic'
  | 'established_media'
  | 'official_docs'
  | 'encyclopedic'
  | 'community'
  | 'general_web';

export interface WebSearchResult {
  id: string;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  publishedAt: string | null;
  accessedAt: string;
  provider: Exclude<SearchProviderId, 'auto'>;
  sourceEngine?: string;
  category: SearchCategory;
  credibility: SourceCredibilityTier;
  evidenceTier: EvidenceTier;
  score?: number;
}

export interface WebSearchResponse {
  ok: boolean;
  query: string;
  category: SearchCategory;
  region?: string;
  providerUsed: Exclude<SearchProviderId, 'auto'>;
  providersTried: string[];
  results: WebSearchResult[];
  instantAnswer?: {
    title: string | null;
    answer: string;
    url: string | null;
    source: string | null;
  } | null;
  errors: string[];
  errorCode?: FreeSearchErrorCode | null;
  cached: boolean;
  accessedAt: string;
  freeSearchConfigured?: boolean;
  freeSearchReachable?: boolean;
}

export interface WebpageReadResult {
  ok: boolean;
  url: string;
  domain: string;
  title: string;
  author: string | null;
  publishedAt: string | null;
  accessedAt: string;
  excerpt: string;
  content: string;
  headings?: string[];
  wordCount: number;
  truncated: boolean;
  injectionDetected: boolean;
  injectionSignals: string[];
  credibility: SourceCredibilityTier;
  evidenceTier: EvidenceTier;
  error?: string;
}

export type NewsCategory =
  | 'breaking'
  | 'world'
  | 'india'
  | 'assam'
  | 'politics'
  | 'ai_tech'
  | 'science'
  | 'education'
  | 'psychology'
  | 'economics'
  | 'environment'
  | 'health'
  | 'business'
  | 'space'
  | 'cybersecurity'
  | 'sports'
  | 'entertainment'
  | 'custom';

export type ReportClassification = 'breaking' | 'developing' | 'opinion' | 'confirmed' | 'editorial' | 'unverified';

export interface NewsRelatedStory {
  title: string;
  url: string;
  publisher: string;
  publishedAt: string | null;
}

export interface NewsIntelItem {
  id: string;
  title: string;
  summary: string;
  url: string;
  publisher: string;
  category: NewsCategory;
  publishedAt: string | null;
  accessedAt: string;
  imageUrl: string | null;
  credibility: SourceCredibilityTier;
  classification: ReportClassification;
  relatedStories: NewsRelatedStory[];
  clusterSize: number;
}

export interface NewsIntelResponse {
  ok: boolean;
  category: NewsCategory;
  customTopic: string | null;
  items: NewsIntelItem[];
  sourcesChecked: string[];
  errors: string[];
  cached: boolean;
  updatedAtIso: string;
}

export type AcademicSourceId =
  | 'openalex'
  | 'crossref'
  | 'arxiv'
  | 'pubmed'
  | 'europe_pmc'
  | 'biorxiv'
  | 'medrxiv'
  | 'doaj'
  | 'semantic_scholar';

export type PublicationType = 'peer_reviewed' | 'preprint' | 'review' | 'meta_analysis' | 'other';
export type AcademicSort = 'relevance' | 'newest' | 'citations';

export interface AcademicSearchQuery {
  query: string;
  author?: string;
  institution?: string;
  journal?: string;
  doi?: string;
  yearFrom?: number;
  yearTo?: number;
  discipline?: string;
  openAccessOnly?: boolean;
  studyType?: PublicationType | 'all';
  sort?: AcademicSort;
  sources?: AcademicSourceId[];
  limit?: number;
}

export interface ExternalDiscoveryLink {
  id: string;
  name: string;
  url: string;
  accessType: 'open' | 'publisher' | 'index';
  note: string;
}

export interface AcademicPaper {
  id: string;
  title: string;
  authors: string[];
  publishedAt: string | null;
  year: number | null;
  venue: string;
  source: AcademicSourceId;
  abstract: string | null;
  doi: string | null;
  citationCount: number | null;
  openAccess: boolean;
  url: string;
  pdfUrl: string | null;
  publicationType: PublicationType;
  peerReviewed: boolean;
  concepts: string[];
  accessedAt: string;
}

export interface AcademicSearchResponse {
  ok: boolean;
  query: string;
  papers: AcademicPaper[];
  sourcesQueried: AcademicSourceId[];
  discoveryLinks?: ExternalDiscoveryLink[];
  errors: string[];
  cached: boolean;
  accessedAt: string;
}

export type PaperAccessLevel = 'full_text' | 'abstract_only' | 'metadata_only';

export interface PaperReadingReport {
  ok: boolean;
  paper: {
    title: string;
    authors: string[];
    year: number | null;
    venue: string;
    doi: string | null;
    url: string;
    pdfUrl: string | null;
    publicationType: PublicationType;
    peerReviewed: boolean;
    source: AcademicSourceId | 'url';
  };
  accessLevel: PaperAccessLevel;
  accessNote: string;
  researchQuestion: string;
  methodology: string;
  keyFindings: string[];
  limitations: string[];
  conflictsAndUncertainty: string;
  plainLanguageExplanation: string;
  spokenOverview: string;
  accessedAt: string;
  error?: string;
}

export interface ResearchCitation {
  index: number;
  title: string;
  url: string;
  source: string;
  publishedAt: string | null;
  accessedAt: string;
  doi?: string | null;
  evidenceTier: EvidenceTier;
  credibility: SourceCredibilityTier;
  publicationType?: PublicationType;
}

export interface SourceVerificationResult {
  overallConfidence: 'high' | 'moderate' | 'low' | 'insufficient';
  sourceCount: number;
  uniqueDomains: number;
  credibilityBreakdown: Partial<Record<SourceCredibilityTier, number>>;
  peerReviewedCount: number;
  preprintCount: number;
  opinionCount: number;
  developingCount: number;
  staleCount: number;
  warnings: string[];
  notes: string[];
}

export interface ResearchAgentReport {
  ok: boolean;
  id: string;
  question: string;
  mode: 'online' | 'offline';
  generatedQueries: string[];
  stages: Array<{ step: string; detail: string; count?: number }>;
  summary: string;
  spokenOverview: string;
  voiceMood: 'calm' | 'curiosity' | 'storytelling' | 'teaching' | 'neutral';
  sections: Array<{
    heading: string;
    body: string;
    evidenceTier: EvidenceTier;
    citationIndices: number[];
  }>;
  disagreements: string[];
  uncertaintyNote: string;
  verification?: SourceVerificationResult;
  citations: ResearchCitation[];
  followUpSuggestions: string[];
  modelUsed: string | null;
  createdAt: string;
  error?: string;
}

export interface SavedResearchSource {
  id: string;
  kind: 'article' | 'paper' | 'webpage' | 'investigation' | 'product';
  title: string;
  url: string;
  publisherOrVenue: string;
  authors?: string[];
  publishedAt: string | null;
  accessedAt: string;
  summary: string;
  abstract?: string | null;
  doi?: string | null;
  pdfUrl?: string | null;
  citationCount?: number | null;
  openAccess?: boolean;
  publicationType?: PublicationType;
  credibility?: SourceCredibilityTier;
  collectionId: string | null;
  readingList: boolean;
  read: boolean;
  notes: string;
  tags: string[];
  savedAt: string;
}

export interface ResearchCollection {
  id: string;
  name: string;
  description: string;
  createdAt: string;
}

export interface ResearchHistoryEntry {
  id: string;
  kind: 'web' | 'news' | 'academic' | 'agent' | 'page' | 'shopping';
  query: string;
  resultCount: number;
  at: string;
}

export interface ResearchVaultSnapshot {
  sources: SavedResearchSource[];
  collections: ResearchCollection[];
  history: ResearchHistoryEntry[];
  recentInvestigations: ResearchAgentReport[];
}

export type CitationFormat = 'apa' | 'mla' | 'ieee' | 'chicago' | 'harvard' | 'bibtex' | 'ris';

export interface ShoppingProduct {
  id: string;
  title: string;
  url: string;
  retailer: string;
  brand?: string | null;
  imageUrl?: string | null;
  snippet: string;
  priceInr: number | null;
  priceDisplay: string;
  priceVerified: boolean;
  rating?: number | null;
  reviewCount?: number | null;
  color?: string | null;
  material?: string | null;
  style?: string | null;
  size?: string | null;
  availabilityNote: string;
  withinBudget: boolean | null;
  sourceEngine: string;
  accessedAt: string;
}

export interface ShoppingFilters {
  budgetInr?: number | null;
  merchant?: string | null;
  brand?: string | null;
  size?: string | null;
  color?: string | null;
  material?: string | null;
  style?: string | null;
  minRating?: number | null;
}

export interface ShoppingSearchResponse {
  ok: boolean;
  query: string;
  budgetInr: number | null;
  region: 'IN' | 'GLOBAL';
  products: ShoppingProduct[];
  retailerSearchLinks: ExternalDiscoveryLink[];
  merchantsQueried?: string[];
  blockedMerchants?: string[];
  appliedFilters?: ShoppingFilters;
  honestyNote: string;
  providerUsed: 'freesearch' | 'public' | 'links_only';
  freeSearchConfigured: boolean;
  errors: string[];
  accessedAt: string;
}

export interface ProviderHealthItem {
  id: string;
  name: string;
  kind: 'meta_search' | 'public_api' | 'academic' | 'news';
  status: 'online' | 'degraded' | 'offline' | 'unconfigured';
  latencyMs: number | null;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  requests: number;
  cacheHits: number;
}

export interface FreeSearchPublicStatus {
  configured: boolean;
  source: 'vault' | 'env' | 'none';
  hasServiceUrl: boolean;
  maskedUrl: string | null;
  hasApiKey: boolean;
  maskedKey: string | null;
  authScheme: FreeSearchAuthScheme;
  customHeaderName: string | null;
  status: 'online' | 'degraded' | 'offline' | 'unconfigured' | 'auth_failed';
  connectionState: FreeSearchConnectionState;
  latencyMs: number | null;
  engineCount: number | null;
  updatedAt: string | null;
  lastVerifiedAt: string | null;
  lastCheckedAt: string | null;
  lastErrorCode: FreeSearchErrorCode | null;
  lastErrorMessage: string | null;
}

export interface ProviderHealthSnapshot {
  ok: boolean;
  offlineLock: boolean;
  aiMode: string;
  freeSearch: FreeSearchPublicStatus & {
    reachable: boolean;
    message: string;
  };
  unpaywallConfigured: boolean;
  providers: ProviderHealthItem[];
  lastSuccessfulSearchAt: string | null;
  totalCacheHits: number;
  checkedAtIso: string;
}
