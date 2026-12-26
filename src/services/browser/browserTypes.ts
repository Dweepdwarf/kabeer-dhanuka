/**
 * VISION — Universal AI Browser: Shared Architecture Types.
 *
 * Shared contract consumed by:
 *   1. VISION Backend (`/api/browser/*`)
 *   2. Integrated VISION Browser Workspace (`BrowserWorkspace.tsx`)
 *   3. Standalone Windows Electron + Chromium Browser (`desktop-browser/`)
 */

export type BrowserEngineMode =
  | 'electron_chromium'
  | 'playwright_chromium'
  | 'safe_reader_fallback';

export type BrowserPermissionKind =
  | 'camera'
  | 'microphone'
  | 'geolocation'
  | 'notifications'
  | 'downloads'
  | 'automation'
  | 'clipboard';

export type BrowserPermissionPolicy = 'allow' | 'ask' | 'block';

export interface BrowserProfile {
  id: string;
  name: string;
  accentColor: string;
  defaultSearchEngine: 'google' | 'duckduckgo' | 'wikipedia';
  ownerScopeKey?: string;
  isDefault?: boolean;
  automationPaused?: boolean;
  clearPartitionRequestedAt?: string | null;
  createdAtIso: string;
}

export interface BrowserProfileLock {
  profileId: string;
  ownerClientId: string;
  ownerKind: 'integrated' | 'electron_desktop' | 'playwright_chromium';
  pid: number | null;
  acquiredAtIso: string;
  expiresAtIso: string;
}

export interface BrowserClosedTab {
  id: string;
  sessionId: string;
  profileId: string;
  url: string;
  title: string;
  groupName: string | null;
  closedAtIso: string;
}

export interface BrowserSession {
  id: string;
  profileId: string;
  name: string;
  activeTabId: string | null;
  updatedAtIso: string;
}

export interface BrowserLinkItem {
  text: string;
  url: string;
  domain: string;
}

export interface BrowserPageSnapshot {
  url: string;
  kind: 'home' | 'search' | 'page' | 'error';
  title: string;
  domain: string;
  excerpt: string;
  content: string;
  headings: string[];
  links: BrowserLinkItem[];
  searchResults?: Array<{
    title: string;
    url: string;
    domain: string;
    snippet: string;
    credibility: string;
    publishedAt: string | null;
  }>;
  wordCount: number;
  credibility: string;
  injectionDetected: boolean;
  injectionSignals: string[];
  engineMode: BrowserEngineMode;
  screenshotDataUrl: string | null;
  fetchedAtIso: string;
  error?: string;
}

export interface BrowserTab {
  id: string;
  sessionId: string;
  profileId: string;
  url: string;
  title: string;
  pinned: boolean;
  groupName: string | null;
  historyStack: string[];
  historyIndex: number;
  canGoBack: boolean;
  canGoForward: boolean;
  engineMode: BrowserEngineMode;
  snapshot: BrowserPageSnapshot | null;
  lastAccessedIso: string;
}

export interface BrowserBookmark {
  id: string;
  profileId: string;
  url: string;
  title: string;
  folder: string;
  createdAtIso: string;
}

export interface BrowserHistoryEntry {
  id: string;
  profileId: string;
  url: string;
  title: string;
  engineMode: BrowserEngineMode;
  visitedAtIso: string;
}

export interface BrowserPermissionRule {
  id: string;
  profileId: string;
  origin: string;
  permission: BrowserPermissionKind;
  policy: BrowserPermissionPolicy;
  updatedAtIso: string;
}

export interface BrowserAuditEntry {
  id: string;
  profileId: string;
  action: string;
  target: string;
  status: 'ok' | 'blocked' | 'requires_confirmation' | 'host_required' | 'error';
  detail: string;
  createdAtIso: string;
}

export interface BrowserRuntimeStatus {
  engineMode: BrowserEngineMode;
  chromiumAvailable: boolean;
  chromiumPath: string | null;
  playwrightHostConfigured: boolean;
  playwrightHostUrlMasked: string | null;
  googleCseConfigured: boolean;
  defaultSearchEngine: 'google';
  electronPackagePresent: boolean;
  killSwitchEngaged: boolean;
  honestSummary: string;
  checkedAtIso: string;
}

export type BrowserAutomationAction =
  | 'click'
  | 'type'
  | 'scroll'
  | 'submit'
  | 'screenshot'
  | 'extract';

export interface BrowserSettings {
  profileId: string;
  defaultSearchEngine: 'google' | 'duckduckgo' | 'wikipedia';
  homepageUrl: string;
  restoreSessionsOnStartup: boolean;
  sidebarDefaultOpen: boolean;
  downloadDirectoryLabel: string;
  allowAddToCart: boolean;
  zoomPercent: number;
  updatedAtIso: string;
}

export interface BrowserDownloadEntry {
  id: string;
  profileId: string;
  url: string;
  filename: string;
  mimeType: string;
  sizeBytes: number | null;
  status: 'pending_approval' | 'completed' | 'cancelled' | 'blocked';
  source: 'integrated' | 'electron_desktop';
  createdAtIso: string;
}

export interface BrowserShoppingCandidate {
  title: string;
  url: string;
  domain: string;
  category: string;
  priceText: string | null;
  priceValue: number | null;
  currency: string | null;
  ratingText: string | null;
  snippet: string;
  verifiedFromSource: boolean;
}

export interface BrowserResearchReport {
  ok: boolean;
  objective: string;
  providerUsed: string;
  openedTabs: Array<{ tabId: string; title: string; url: string; domain: string; wordCount: number; injectionDetected: boolean }>;
  summary: string;
  sources: Array<{ title: string; url: string; domain: string; credibility: string }>;
  uncertainties: string[];
  usedAi: boolean;
}

