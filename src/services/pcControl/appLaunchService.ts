/**
 * VISION — Real-World App Launching, Website Navigation & Computer-Control Coordinator.
 *
 * Implements the full pipeline:
 *   UNDERSTAND -> PLAN -> AUTHORISE -> EXECUTE -> OBSERVE -> VERIFY -> REPORT
 *
 * Security invariants:
 * - Strictly allowlisted applications, folders, and URI schemes (never arbitrary shell commands).
 * - Only reports success after observing real execution results from either:
 *     1. Paired Windows Companion device (`deviceBridge.ts` WebSocket/HTTP ACK + verification)
 *     2. Local Windows PC Agent daemon (`JARVIS_PC_AGENT_URL` HTTP API + verification)
 *     3. Integrated VISION Browser (`browserStore.ts` + `browserEngine.ts` live snapshot)
 * - Never pretends a disconnected desktop app was opened on the user's PC.
 * - Exposes honest live capability states to the AI prompt layer so the model
 *   never falsely says "I don't have control over apps or browsers".
 */

import { isKillSwitchEngaged } from './killSwitch.ts';
import {
  getCommandForScope,
  listDevicesForScope,
  queueCompanionCommand,
  waitForCommandSettlement,
  type CompanionCommandRecord,
  type PairedDevicePublic,
} from './deviceBridge.ts';
import { appendAuditChainEntry } from './auditChain.ts';
import {
  activateTab,
  clearWebsiteData,
  createTab,
  deleteTab,
  ensureDefaultProfileForScope,
  findTabBySiteOrTitle,
  getTab,
  listTabs,
  reopenLastClosedTab,
  setAutomationPaused,
} from '../browser/browserStore.ts';
import { getBrowserRuntimeStatus, navigateTab } from '../browser/browserEngine.ts';
import { validateExternalHttpUrl } from '../research/security.ts';

export type ControlDestination = 'auto' | 'computer' | 'vision_browser';

export type DesktopIntentKind =
  | 'open_app'
  | 'open_folder'
  | 'open_url_search'
  | 'switch_window'
  | 'screen_inspect'
  | 'browser_switch_tab'
  | 'browser_close_tab'
  | 'browser_reopen_tab'
  | 'browser_profile_nav'
  | 'browser_pause'
  | 'browser_resume'
  | 'browser_clear_data';

export interface AppCatalogEntry {
  id: string;
  label: string;
  aliases: string[];
  kind: 'desktop' | 'web_and_desktop' | 'system';
  windowsExecutables: string[];
  windowsUri?: string;
  uwpHints?: string[];
  webUrl?: string;
  searchUrlTemplate?: string;
  processHints: string[];
}

export const APP_LAUNCH_CATALOG: AppCatalogEntry[] = [
  {
    id: 'instagram',
    label: 'Instagram',
    aliases: ['instagram', 'insta', 'ig'],
    kind: 'web_and_desktop',
    windowsExecutables: [],
    uwpHints: ['Instagram', 'Facebook.InstagramBeta'],
    webUrl: 'https://www.instagram.com/',
    processHints: ['instagram'],
  },
  {
    id: 'youtube',
    label: 'YouTube',
    aliases: ['youtube', 'yt'],
    kind: 'web_and_desktop',
    windowsExecutables: [],
    uwpHints: ['YouTube'],
    webUrl: 'https://www.youtube.com/',
    searchUrlTemplate: 'https://www.youtube.com/results?search_query={q}',
    processHints: ['youtube'],
  },
  {
    id: 'google',
    label: 'Google',
    aliases: ['google', 'google search'],
    kind: 'web_and_desktop',
    windowsExecutables: [],
    webUrl: 'https://www.google.com/',
    searchUrlTemplate: 'https://www.google.com/search?q={q}',
    processHints: [],
  },
  {
    id: 'gmail',
    label: 'Gmail',
    aliases: ['gmail', 'google mail'],
    kind: 'web_and_desktop',
    windowsExecutables: [],
    webUrl: 'https://mail.google.com/',
    searchUrlTemplate: 'https://mail.google.com/mail/u/0/#search/{q}',
    processHints: [],
  },
  {
    id: 'chrome',
    label: 'Google Chrome',
    aliases: ['chrome', 'google chrome'],
    kind: 'desktop',
    windowsExecutables: ['chrome.exe'],
    uwpHints: ['Google Chrome'],
    processHints: ['chrome'],
  },
  {
    id: 'edge',
    label: 'Microsoft Edge',
    aliases: ['edge', 'microsoft edge', 'msedge'],
    kind: 'desktop',
    windowsExecutables: ['msedge.exe'],
    windowsUri: 'microsoft-edge:',
    processHints: ['msedge'],
  },
  {
    id: 'firefox',
    label: 'Firefox',
    aliases: ['firefox', 'mozilla firefox'],
    kind: 'desktop',
    windowsExecutables: ['firefox.exe'],
    processHints: ['firefox'],
  },
  {
    id: 'spotify',
    label: 'Spotify',
    aliases: ['spotify'],
    kind: 'web_and_desktop',
    windowsExecutables: ['spotify.exe'],
    windowsUri: 'spotify:',
    uwpHints: ['Spotify'],
    webUrl: 'https://open.spotify.com/',
    searchUrlTemplate: 'https://open.spotify.com/search/{q}',
    processHints: ['spotify'],
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    aliases: ['whatsapp', 'whatsapp desktop'],
    kind: 'web_and_desktop',
    windowsExecutables: [],
    windowsUri: 'whatsapp:',
    uwpHints: ['WhatsApp'],
    webUrl: 'https://web.whatsapp.com/',
    processHints: ['whatsapp'],
  },
  {
    id: 'discord',
    label: 'Discord',
    aliases: ['discord'],
    kind: 'web_and_desktop',
    windowsExecutables: ['discord.exe'],
    windowsUri: 'discord:',
    uwpHints: ['Discord'],
    webUrl: 'https://discord.com/app',
    processHints: ['discord'],
  },
  {
    id: 'telegram',
    label: 'Telegram',
    aliases: ['telegram'],
    kind: 'web_and_desktop',
    windowsExecutables: ['telegram.exe'],
    windowsUri: 'tg:',
    uwpHints: ['Telegram'],
    webUrl: 'https://web.telegram.org/',
    processHints: ['telegram'],
  },
  {
    id: 'slack',
    label: 'Slack',
    aliases: ['slack'],
    kind: 'web_and_desktop',
    windowsExecutables: ['slack.exe'],
    windowsUri: 'slack:',
    uwpHints: ['Slack'],
    webUrl: 'https://app.slack.com/',
    processHints: ['slack'],
  },
  {
    id: 'explorer',
    label: 'File Explorer',
    aliases: ['file explorer', 'explorer', 'windows explorer', 'my computer', 'this pc', 'files'],
    kind: 'system',
    windowsExecutables: ['explorer.exe'],
    processHints: ['explorer'],
  },
  {
    id: 'settings',
    label: 'Windows Settings',
    aliases: ['settings', 'windows settings', 'system settings', 'pc settings'],
    kind: 'system',
    windowsExecutables: [],
    windowsUri: 'ms-settings:',
    processHints: ['systemsettings'],
  },
  {
    id: 'vscode',
    label: 'VS Code',
    aliases: ['vs code', 'vscode', 'visual studio code'],
    kind: 'desktop',
    windowsExecutables: ['code.cmd', 'code.exe', 'code'],
    uwpHints: ['Visual Studio Code'],
    processHints: ['code'],
  },
  {
    id: 'notepad',
    label: 'Notepad',
    aliases: ['notepad'],
    kind: 'system',
    windowsExecutables: ['notepad.exe'],
    processHints: ['notepad'],
  },
  {
    id: 'calculator',
    label: 'Calculator',
    aliases: ['calculator', 'calc'],
    kind: 'system',
    windowsExecutables: ['calc.exe'],
    windowsUri: 'ms-calculator:',
    processHints: ['calculator', 'calculatorapp'],
  },
  {
    id: 'task_manager',
    label: 'Task Manager',
    aliases: ['task manager', 'taskmgr'],
    kind: 'system',
    windowsExecutables: ['taskmgr.exe'],
    processHints: ['taskmgr'],
  },
  {
    id: 'terminal',
    label: 'Windows Terminal',
    aliases: ['terminal', 'windows terminal', 'wt'],
    kind: 'system',
    windowsExecutables: ['wt.exe'],
    processHints: ['windowsterminal'],
  },
  {
    id: 'word',
    label: 'Microsoft Word',
    aliases: ['word', 'microsoft word', 'ms word'],
    kind: 'desktop',
    windowsExecutables: ['winword.exe'],
    processHints: ['winword'],
  },
  {
    id: 'excel',
    label: 'Microsoft Excel',
    aliases: ['excel', 'microsoft excel', 'ms excel'],
    kind: 'desktop',
    windowsExecutables: ['excel.exe'],
    processHints: ['excel'],
  },
  {
    id: 'powerpoint',
    label: 'Microsoft PowerPoint',
    aliases: ['powerpoint', 'microsoft powerpoint', 'ppt'],
    kind: 'desktop',
    windowsExecutables: ['powerpnt.exe'],
    processHints: ['powerpnt'],
  },
  {
    id: 'github',
    label: 'GitHub',
    aliases: ['github'],
    kind: 'web_and_desktop',
    windowsExecutables: [],
    webUrl: 'https://github.com/',
    searchUrlTemplate: 'https://github.com/search?q={q}',
    processHints: [],
  },
  {
    id: 'x',
    label: 'X (Twitter)',
    aliases: ['x', 'twitter'],
    kind: 'web_and_desktop',
    windowsExecutables: [],
    webUrl: 'https://x.com/',
    searchUrlTemplate: 'https://x.com/search?q={q}',
    processHints: [],
  },
  {
    id: 'notion',
    label: 'Notion',
    aliases: ['notion'],
    kind: 'web_and_desktop',
    windowsExecutables: ['notion.exe'],
    uwpHints: ['Notion'],
    webUrl: 'https://www.notion.so/',
    processHints: ['notion'],
  },
  {
    id: 'reddit',
    label: 'Reddit',
    aliases: ['reddit'],
    kind: 'web_and_desktop',
    windowsExecutables: [],
    webUrl: 'https://www.reddit.com/',
    searchUrlTemplate: 'https://www.reddit.com/search/?q={q}',
    processHints: [],
  },
  {
    id: 'onedrive',
    label: 'OneDrive',
    aliases: ['onedrive', 'one drive'],
    kind: 'web_and_desktop',
    windowsExecutables: ['onedrive.exe'],
    webUrl: 'https://onedrive.live.com/',
    processHints: ['onedrive'],
  },
  {
    id: 'dropbox',
    label: 'Dropbox',
    aliases: ['dropbox'],
    kind: 'web_and_desktop',
    windowsExecutables: ['dropbox.exe'],
    webUrl: 'https://www.dropbox.com/',
    processHints: ['dropbox'],
  },
];

export const ALLOWLISTED_FOLDERS = new Set(['downloads', 'documents', 'desktop', 'pictures']);

const ALIAS_TO_APP = new Map<string, AppCatalogEntry>();
for (const entry of APP_LAUNCH_CATALOG) {
  for (const alias of entry.aliases) {
    ALIAS_TO_APP.set(alias.toLowerCase(), entry);
  }
}

export function resolveCatalogApp(rawName: string): AppCatalogEntry | null {
  const cleaned = rawName
    .toLowerCase()
    .replace(/\b(app|application|desktop|website|site|page|browser)\b/g, '')
    .replace(/[.,!?]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  if (ALIAS_TO_APP.has(cleaned)) return ALIAS_TO_APP.get(cleaned)!;
  for (const entry of APP_LAUNCH_CATALOG) {
    if (entry.aliases.some((a) => cleaned === a || cleaned.startsWith(`${a} `))) {
      return entry;
    }
  }
  return null;
}

export interface DesktopActionIntent {
  matched: true;
  kind: DesktopIntentKind;
  destination: ControlDestination;
  app?: AppCatalogEntry;
  folder?: 'downloads' | 'documents' | 'desktop' | 'pictures';
  url?: string;
  searchQuery?: string;
  followUpGoal?: string | null;
  openInNewTab?: boolean;
  siteKeyword?: string;
  rawTarget: string;
}

function detectDestination(text: string): { destination: ControlDestination; stripped: string } {
  let stripped = text.trim();
  let destination: ControlDestination = 'auto';

  if (/\b(in|using|inside|with)\s+(the\s+)?(vision\s+browser|integrated\s+browser|built[- ]in\s+browser|browser\s+tab|vision)\b/i.test(stripped)) {
    destination = 'vision_browser';
    stripped = stripped
      .replace(/\s*\b(in|using|inside|with)\s+(the\s+)?(vision\s+browser|integrated\s+browser|built[- ]in\s+browser|browser\s+tab|vision)\b/gi, '')
      .trim();
  } else if (/\b(on|in)\s+(my\s+)?(computer|pc|laptop|desktop|windows)\b/i.test(stripped)) {
    destination = 'computer';
    stripped = stripped
      .replace(/\s*\b(on|in)\s+(my\s+)?(computer|pc|laptop|desktop|windows)\b/gi, '')
      .trim();
  }
  return { destination, stripped };
}

export function classifyDesktopActionIntent(rawMessage: string): DesktopActionIntent | null {
  const original = rawMessage
    .trim()
    .replace(/^(hey|ok|okay|please|can you|could you|would you)\s+/i, '')
    .replace(/^(vision|jarvis)[\s,.:!?-]+/i, '')
    .replace(/^(please|can you|could you|would you)\s+/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();

  if (!original || original.length > 260) return null;

  const { destination, stripped: baseStripped } = detectDestination(original);
  let stripped = baseStripped;
  let openInNewTab = false;
  if (/\s+in\s+(?:a\s+|an\s+)?(?:new|another|separate)\s+tab$/i.test(stripped)) {
    openInNewTab = true;
    stripped = stripped.replace(/\s+in\s+(?:a\s+|an\s+)?(?:new|another|separate)\s+tab$/i, '').trim();
  }
  const lower = stripped.toLowerCase();

  // Do NOT intercept questions asking HOW to do something or informational queries
  if (/^(how|what|why|when|where|who|explain|tell me about|is|are|can i|should i)\b/i.test(lower)) {
    return null;
  }

  // 0. Chat-native browser session controls & follow-ups
  if (/^(?:pause|stop|halt)\s+(?:browser\s+)?automation$/i.test(lower) || /^(?:take|give me)\s+manual\s+control$/i.test(lower) || /^let me\s+(?:log\s*in|sign\s*in|take over)/i.test(lower)) {
    return {
      matched: true,
      kind: 'browser_pause',
      destination: 'vision_browser',
      rawTarget: 'Pause browser automation',
    };
  }
  if (/^(?:resume|continue|start)\s+(?:browser\s+)?automation$/i.test(lower) || /^you can continue(?:\s+now)?$/i.test(lower)) {
    return {
      matched: true,
      kind: 'browser_resume',
      destination: 'vision_browser',
      rawTarget: 'Resume browser automation',
    };
  }
  if (/^(?:reopen|restore)\s+(?:the\s+|my\s+)?(?:last\s+)?closed\s+tab$/i.test(lower) || /^reopen\s+tab$/i.test(lower)) {
    return {
      matched: true,
      kind: 'browser_reopen_tab',
      destination: 'vision_browser',
      rawTarget: 'Reopen closed tab',
    };
  }
  const closeTabMatch = /^close\s+(?:this|the\s+current|current|the)\s+tab$/i.exec(lower);
  if (closeTabMatch) {
    return {
      matched: true,
      kind: 'browser_close_tab',
      destination: 'vision_browser',
      rawTarget: 'Current tab',
    };
  }
  const closeNamedTab = /^close\s+(?:the\s+|my\s+)?([a-z0-9 .+-]+?)\s+tab$/i.exec(stripped);
  if (closeNamedTab) {
    const kw = closeNamedTab[1].trim();
    return {
      matched: true,
      kind: 'browser_close_tab',
      destination: 'vision_browser',
      siteKeyword: kw,
      rawTarget: `${kw} tab`,
    };
  }
  if (/^(?:go to|open|show|view)\s+my\s+profile$/i.test(lower)) {
    return {
      matched: true,
      kind: 'browser_profile_nav',
      destination: 'vision_browser',
      rawTarget: 'My profile',
    };
  }
  const clearDataMatch = /^clear\s+(?:all\s+)?(?:website|site|browser)\s+data(?:\s+for\s+([a-z0-9.-]+))?$/i.exec(stripped);
  if (clearDataMatch) {
    const site = clearDataMatch[1]?.trim();
    return {
      matched: true,
      kind: 'browser_clear_data',
      destination: 'vision_browser',
      siteKeyword: site,
      rawTarget: site ? `${site} website data` : 'all website data',
    };
  }
  const logoutMatch = /^(?:log\s*out|sign\s*out)\s+(?:of|from)\s+([a-z0-9 .+-]+)$/i.exec(stripped);
  if (logoutMatch) {
    const site = logoutMatch[1].trim();
    return {
      matched: true,
      kind: 'browser_clear_data',
      destination: 'vision_browser',
      siteKeyword: site,
      rawTarget: `Sign out of ${site}`,
    };
  }
  const returnTabMatch = /^(?:return to|switch back to|go back to|back to)\s+(?:my\s+|the\s+)?([a-z0-9 .+-]+?)(?:\s+tab)?$/i.exec(stripped);
  if (returnTabMatch) {
    const app = resolveCatalogApp(returnTabMatch[1]);
    const kw = app?.id ?? returnTabMatch[1].trim();
    return {
      matched: true,
      kind: 'browser_switch_tab',
      destination: 'vision_browser',
      app: app ?? undefined,
      siteKeyword: kw,
      url: app?.webUrl,
      rawTarget: app?.label ?? returnTabMatch[1].trim(),
    };
  }

  // 1. Folder opening ("Open my Downloads folder", "Open Downloads")
  const folderMatch = /^(?:open|show|go to)\s+(?:my\s+)?(downloads|documents|desktop|pictures)(?:\s+folder|\s+directory)?$/i.exec(stripped);
  if (folderMatch) {
    const folder = folderMatch[1].toLowerCase() as 'downloads' | 'documents' | 'desktop' | 'pictures';
    return {
      matched: true,
      kind: 'open_folder',
      destination: destination === 'vision_browser' ? 'computer' : destination,
      folder,
      rawTarget: `${folder} folder`,
    };
  }

  // 2. Explicit app + search ("Open YouTube and search for a python tutorial", "Search YouTube for ...")
  const openAndSearch = /^(?:open|launch|go to)\s+([a-z0-9 .+-]+?)\s+and\s+(?:search|look up|find)(?:\s+for)?\s+(.+)$/i.exec(stripped);
  if (openAndSearch) {
    const app = resolveCatalogApp(openAndSearch[1]);
    const query = openAndSearch[2].trim();
    if (app && query) {
      const targetUrl = app.searchUrlTemplate
        ? app.searchUrlTemplate.replace('{q}', encodeURIComponent(query))
        : app.webUrl ?? `https://www.google.com/search?q=${encodeURIComponent(`${app.label} ${query}`)}`;
      return {
        matched: true,
        kind: 'open_url_search',
        destination,
        app,
        url: targetUrl,
        searchQuery: query,
        openInNewTab,
        rawTarget: `${app.label} search: ${query}`,
      };
    }
  }

  // "Search for X on Google", "Search X on YouTube", "Google X"
  const searchOn = /^search(?:\s+for)?\s+(.+?)\s+on\s+(google|youtube|github|reddit|x|twitter|spotify)$/i.exec(stripped);
  if (searchOn) {
    const query = searchOn[1].trim();
    const app = resolveCatalogApp(searchOn[2]);
    if (app && query && app.searchUrlTemplate) {
      return {
        matched: true,
        kind: 'open_url_search',
        destination,
        app,
        url: app.searchUrlTemplate.replace('{q}', encodeURIComponent(query)),
        searchQuery: query,
        rawTarget: `${app.label} search: ${query}`,
      };
    }
  }
  const googleDirect = /^(?:google|search google for)\s+(.+)$/i.exec(stripped);
  if (googleDirect && googleDirect[1].trim().length >= 2) {
    const q = googleDirect[1].trim();
    const google = resolveCatalogApp('google')!;
    return {
      matched: true,
      kind: 'open_url_search',
      destination,
      app: google,
      url: google.searchUrlTemplate!.replace('{q}', encodeURIComponent(q)),
      searchQuery: q,
      rawTarget: `Google search: ${q}`,
    };
  }

  // 3. Open app + follow-up goal ("Open Instagram and check my notifications")
  const openAndGoal = /^(?:open|launch|start)\s+([a-z0-9 .+-]+?)\s+and\s+(.+)$/i.exec(stripped);
  if (openAndGoal) {
    // Let Spotify + play or "snap left" be handled by their specialized coordinators first
    const appName = openAndGoal[1].trim();
    const goal = openAndGoal[2].trim();
    if (!/\bplay\b/i.test(goal) && !/^snap\b/i.test(goal)) {
      const app = resolveCatalogApp(appName);
      if (app) {
        return {
          matched: true,
          kind: 'open_app',
          destination,
          app,
          url: app.webUrl,
          followUpGoal: goal,
          rawTarget: app.label,
        };
      }
    }
  }

  // 4. Switch / focus window ("Switch to Chrome", "Focus VS Code")
  const switchMatch = /^(?:switch to|focus|bring up|activate)\s+([a-z0-9 .+-]+)$/i.exec(stripped);
  if (switchMatch) {
    const app = resolveCatalogApp(switchMatch[1]);
    if (app) {
      return {
        matched: true,
        kind: 'switch_window',
        destination: 'computer',
        app,
        rawTarget: app.label,
      };
    }
  }

  // 5. Explicit screen screenshot / active window inspection
  if (/^(?:take|capture)\s+(?:a\s+)?screenshot(?:\s+of\s+my\s+screen)?$/i.test(lower)) {
    return {
      matched: true,
      kind: 'screen_inspect',
      destination: 'computer',
      rawTarget: 'screenshot',
    };
  }

  // 6. Direct open/launch app or URL ("Open Instagram", "Launch Chrome", "Open https://example.com")
  const openMatch = /^(?:open|launch|start|go to|visit|navigate to)\s+(?:the\s+)?(.+)$/i.exec(stripped);
  if (openMatch) {
    const target = openMatch[1].trim();
    // Skip Spotify playback / playlist commands or software dev studio asks
    if (/\b(playlist|song|music|track|studio|settings\s*->|tab)\b/i.test(target) && !/^settings$/i.test(target) && !/^windows settings$/i.test(target)) {
      return null;
    }

    // Explicit URL or domain
    if (/^https?:\/\//i.test(target) || (!/\s/.test(target) && /^[a-z0-9-]+(\.[a-z0-9-]+)+(?:\/.*)?$/i.test(target))) {
      const candidate = /^https?:\/\//i.test(target) ? target : `https://${target}`;
      const valid = validateExternalHttpUrl(candidate);
      if (valid) {
        return {
          matched: true,
          kind: 'open_url_search',
          destination: openInNewTab ? 'vision_browser' : destination,
          url: valid,
          openInNewTab,
          rawTarget: valid,
        };
      }
    }

    const app = resolveCatalogApp(target);
    if (app) {
      return {
        matched: true,
        kind: 'open_app',
        destination: openInNewTab ? 'vision_browser' : destination,
        app,
        url: app.webUrl,
        openInNewTab,
        rawTarget: app.label,
      };
    }
  }

  return null;
}

export interface LiveControlCapabilities {
  killSwitchEngaged: boolean;
  windowsCompanion: {
    status: 'connected' | 'paired_offline' | 'not_paired';
    onlineDevice: PairedDevicePublic | null;
    pairedCount: number;
  };
  localPcDaemon: {
    status: 'configured' | 'not_configured';
    loopbackOnly: boolean;
  };
  visionBrowser: {
    status: 'available';
    engineMode: string;
    playwrightHostConfigured: boolean;
  };
  promptSummary: string;
}

export function getLiveControlCapabilities(scopeKey = 'local_workspace'): LiveControlCapabilities {
  const devices = listDevicesForScope(scopeKey).filter((d) => !d.revoked);
  const onlineDevice = devices.find((d) => d.online) ?? null;
  const companionStatus: LiveControlCapabilities['windowsCompanion']['status'] = onlineDevice
    ? 'connected'
    : devices.length > 0
      ? 'paired_offline'
      : 'not_paired';

  const daemonUrl = (process.env.JARVIS_PC_AGENT_URL ?? '').trim();
  const loopbackOnly = Boolean(daemonUrl && /^http:\/\/127\.0\.0\.1(:\d+)?$/i.test(daemonUrl));
  const browserStatus = getBrowserRuntimeStatus(scopeKey);
  const ks = isKillSwitchEngaged();

  const lines = [
    `Live device & browser capability status (be strictly truthful — NEVER claim you lack app/browser control when a capability is connected or available):`,
    `- Kill Switch: ${ks ? 'ENGAGED (all device automation halted)' : 'clear'}.`,
    `- Windows Companion Bridge: ${
      onlineDevice
        ? `CONNECTED to "${onlineDevice.name}" via ${onlineDevice.transport} (capabilities: ${onlineDevice.capabilities.join(', ')})`
        : companionStatus === 'paired_offline'
          ? `PAIRED BUT OFFLINE (${devices.length} device(s) paired, none currently online — local Windows app launch unavailable until the agent reconnects)`
          : 'NOT PAIRED (local Windows app launching, mouse/keyboard, and window control require pairing the Windows Companion Agent in Settings → Integrations)'
    }.`,
    `- Local PC Agent Daemon (JARVIS_PC_AGENT_URL): ${
      loopbackOnly ? 'CONFIGURED on 127.0.0.1' : 'NOT CONFIGURED in this cloud environment'
    }.`,
    `- Integrated VISION Browser: AVAILABLE (${browserStatus.engineMode}) — can open websites, run live searches, read extracted content, and summarize pages directly inside VISION.`,
    `- Rules: When asked to open an app/website, report the exact executed result or the exact disconnection status. Never pretend a disconnected action ran.`,
  ];

  return {
    killSwitchEngaged: ks,
    windowsCompanion: {
      status: companionStatus,
      onlineDevice,
      pairedCount: devices.length,
    },
    localPcDaemon: {
      status: loopbackOnly ? 'configured' : 'not_configured',
      loopbackOnly,
    },
    visionBrowser: {
      status: 'available',
      engineMode: browserStatus.engineMode,
      playwrightHostConfigured: browserStatus.playwrightHostConfigured,
    },
    promptSummary: lines.join('\n'),
  };
}

export interface DesktopExecutionReport {
  handled: boolean;
  ok: boolean;
  verified: boolean;
  stage: 'blocked' | 'disconnected' | 'executed_verified' | 'executed_unverified' | 'failed';
  intent: DesktopActionIntent | null;
  destinationUsed: 'windows_companion' | 'local_pc_daemon' | 'vision_browser' | 'none';
  commandId?: string;
  browserTabId?: string;
  browserAction?: 'open' | 'switch' | 'close' | 'pause' | 'resume' | 'clear_data';
  openSection?: 'chat_browser';
  summary: string;
  steps: Array<{ phase: string; status: 'ok' | 'warn' | 'error'; detail: string }>;
}

async function callLocalDaemon(
  path: string,
  body: Record<string, unknown>,
  timeoutMs = 7000,
): Promise<{ reachable: boolean; ok: boolean; status: number; data: Record<string, unknown> }> {
  const daemonUrl = (process.env.JARVIS_PC_AGENT_URL ?? '').trim().replace(/\/+$/, '');
  const daemonToken = (process.env.JARVIS_PC_AGENT_TOKEN ?? '').trim();
  if (!daemonUrl || !/^http:\/\/127\.0\.0\.1(:\d+)?$/i.test(daemonUrl)) {
    return { reachable: false, ok: false, status: 0, data: {} };
  }
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (daemonToken) headers['Authorization'] = `Bearer ${daemonToken}`;
    const res = await fetch(`${daemonUrl}${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { reachable: true, ok: res.ok, status: res.status, data };
  } catch {
    return { reachable: false, ok: false, status: 0, data: {} };
  }
}

async function executeViaVisionBrowser(
  scopeKey: string,
  intent: DesktopActionIntent,
  targetUrl: string,
  notePrefix?: string,
): Promise<DesktopExecutionReport> {
  const { profile, session } = ensureDefaultProfileForScope(scopeKey);
  const steps: DesktopExecutionReport['steps'] = [
    { phase: 'UNDERSTAND', status: 'ok', detail: `Classified "${intent.kind}" → ${intent.rawTarget} (destination: Chat-native browser).` },
    { phase: 'PLAN', status: 'ok', detail: `Open ${targetUrl} inside your persistent VISION browser session inside Chat.` },
  ];

  // Reuse an existing tab for the same site unless the user explicitly asked for a new/another tab
  const reusableTab =
    !intent.openInNewTab && intent.app && intent.kind === 'open_app'
      ? findTabBySiteOrTitle(session.id, intent.app.id) ?? findTabBySiteOrTitle(session.id, intent.app.label)
      : null;

  if (reusableTab) {
    activateTab(reusableTab.id);
    const lines: string[] = [];
    if (notePrefix) lines.push(notePrefix);
    lines.push(
      `Switched to your existing **${intent.app?.label ?? reusableTab.title}** tab right here in Chat so your session stays intact.`,
    );
    if (intent.followUpGoal) {
      lines.push(
        `Follow-up ("${intent.followUpGoal}"): Reading private logged-in content or clicking inside ${intent.app?.label ?? 'this site'} requires your signed-in Chromium window (Windows Desktop Browser or connected Playwright host) with your confirmation.`,
      );
    }
    return {
      handled: true,
      ok: true,
      verified: true,
      stage: 'executed_verified',
      intent,
      destinationUsed: 'vision_browser',
      browserTabId: reusableTab.id,
      browserAction: 'switch',
      openSection: 'chat_browser',
      summary: lines.join('\n\n'),
      steps: [
        ...steps,
        { phase: 'EXECUTE', status: 'ok', detail: `Activated existing persistent tab ${reusableTab.id}.` },
        { phase: 'VERIFY', status: 'ok', detail: `Tab active inside profile "${profile.name}".` },
      ],
    };
  }

  const tab = createTab({
    sessionId: session.id,
    profileId: profile.id,
    url: 'vision://newtab',
    title: intent.app?.label ?? targetUrl,
  });

  const nav = await navigateTab(tab.id, targetUrl, { scopeKey });
  const snap = nav.tab?.snapshot;
  const loadedTitle = snap?.title || intent.app?.label || targetUrl;
  const hasRealContent = Boolean(nav.ok && snap && snap.kind !== 'error' && (snap.wordCount > 0 || (snap.searchResults?.length ?? 0) > 0));

  steps.push({
    phase: 'EXECUTE',
    status: nav.ok ? 'ok' : 'warn',
    detail: nav.ok ? `Opened tab ${tab.id} → ${targetUrl}.` : nav.error || 'Destination blocked or unreachable.',
  });
  steps.push({
    phase: 'VERIFY',
    status: hasRealContent ? 'ok' : 'warn',
    detail: hasRealContent
      ? `Loaded "${loadedTitle}" (${snap?.wordCount ?? 0} words extracted via ${snap?.engineMode}).`
      : `Opened tab in Chat browser, but ${targetUrl} could not be fully read by Safe Live Reader (login/JS-heavy sites require Chromium).`,
  });

  const lines: string[] = [];
  if (notePrefix) lines.push(notePrefix);

  if (hasRealContent) {
    lines.push(
      `Opened **${loadedTitle}** in the **Chat browser panel**${intent.openInNewTab ? ' (new tab)' : ''} and verified it loaded (${snap?.wordCount ?? 0} words extracted).`,
    );
  } else {
    lines.push(
      `Opened **${intent.app?.label ?? targetUrl}** in the **Chat browser panel** ([${targetUrl}](${targetUrl})).`,
      `Note: This site requires a full Chromium session or sign-in to render interactive content — run the standalone Windows Electron browser (\`desktop-browser/\`) or pair the Windows Companion Agent for full live logins.`,
    );
  }

  if (intent.followUpGoal) {
    lines.push(
      `Follow-up ("${intent.followUpGoal}"): Reading private logged-in notifications or clicking inside ${intent.app?.label ?? 'this site'} requires your signed-in Chromium window or Windows Companion accessibility inspection with your confirmation.`,
    );
  }

  appendAuditChainEntry({
    brain: 'pc_operator',
    actionId: 'browser.open_url',
    tier: 'SAFE',
    decision: nav.ok ? 'executed' : 'blocked',
    inputs: { url: targetUrl, tabId: tab.id, intent: intent.kind, profileId: profile.id },
    resultSummary: hasRealContent ? `Verified ${loadedTitle} in Chat browser.` : `Opened ${targetUrl} in Chat browser (limited reader content).`,
  });

  return {
    handled: true,
    ok: nav.ok,
    verified: hasRealContent,
    stage: hasRealContent ? 'executed_verified' : nav.ok ? 'executed_unverified' : 'failed',
    intent,
    destinationUsed: 'vision_browser',
    browserTabId: tab.id,
    browserAction: 'open',
    openSection: 'chat_browser',
    summary: lines.join('\n\n'),
    steps,
  };
}

async function handleChatBrowserControlIntent(
  scopeKey: string,
  intent: DesktopActionIntent,
): Promise<DesktopExecutionReport | null> {
  const { profile, session } = ensureDefaultProfileForScope(scopeKey);
  const tabs = listTabs(session.id);
  const activeTab = (session.activeTabId ? getTab(session.activeTabId) : null) ?? tabs[tabs.length - 1] ?? null;

  if (intent.kind === 'browser_pause') {
    setAutomationPaused(profile.id, true);
    return {
      handled: true,
      ok: true,
      verified: true,
      stage: 'executed_verified',
      intent,
      destinationUsed: 'vision_browser',
      browserTabId: activeTab?.id,
      browserAction: 'pause',
      openSection: 'chat_browser',
      summary: 'Browser automation is now **paused**. You have manual control — sign in or browse normally, then say **"Resume automation"** whenever you want me to continue.',
      steps: [{ phase: 'EXECUTE', status: 'ok', detail: `Paused automation for profile ${profile.id}.` }],
    };
  }

  if (intent.kind === 'browser_resume') {
    setAutomationPaused(profile.id, false);
    return {
      handled: true,
      ok: true,
      verified: true,
      stage: 'executed_verified',
      intent,
      destinationUsed: 'vision_browser',
      browserTabId: activeTab?.id,
      browserAction: 'resume',
      openSection: 'chat_browser',
      summary: 'Browser automation has **resumed** for your active session (permission prompts and confirmation gates remain active).',
      steps: [{ phase: 'EXECUTE', status: 'ok', detail: `Resumed automation for profile ${profile.id}.` }],
    };
  }

  if (intent.kind === 'browser_reopen_tab') {
    const reopened = reopenLastClosedTab(session.id);
    if (!reopened) {
      return {
        handled: true,
        ok: false,
        verified: false,
        stage: 'failed',
        intent,
        destinationUsed: 'vision_browser',
        summary: 'There are no recently closed tabs to reopen in your current browser session.',
        steps: [{ phase: 'EXECUTE', status: 'warn', detail: 'Closed tab history is empty.' }],
      };
    }
    if (reopened.url !== 'vision://newtab') {
      await navigateTab(reopened.id, reopened.url, { scopeKey, pushHistory: false });
    }
    return {
      handled: true,
      ok: true,
      verified: true,
      stage: 'executed_verified',
      intent,
      destinationUsed: 'vision_browser',
      browserTabId: reopened.id,
      browserAction: 'open',
      openSection: 'chat_browser',
      summary: `Reopened **${reopened.title}** (${reopened.url}) in the Chat browser panel.`,
      steps: [{ phase: 'EXECUTE', status: 'ok', detail: `Restored tab ${reopened.id}.` }],
    };
  }

  if (intent.kind === 'browser_close_tab') {
    const target = intent.siteKeyword
      ? findTabBySiteOrTitle(session.id, intent.siteKeyword)
      : activeTab;
    if (!target) {
      return {
        handled: true,
        ok: false,
        verified: false,
        stage: 'failed',
        intent,
        destinationUsed: 'vision_browser',
        summary: intent.siteKeyword
          ? `I couldn't find an open tab matching **${intent.siteKeyword}**.`
          : 'There is no active browser tab to close.',
        steps: [{ phase: 'EXECUTE', status: 'warn', detail: 'Target tab not found.' }],
      };
    }
    deleteTab(target.id);
    const nextTabs = listTabs(session.id);
    return {
      handled: true,
      ok: true,
      verified: true,
      stage: 'executed_verified',
      intent,
      destinationUsed: 'vision_browser',
      browserTabId: nextTabs[nextTabs.length - 1]?.id,
      browserAction: 'close',
      openSection: 'chat_browser',
      summary: `Closed **${target.title}**. Say **"Reopen closed tab"** if you want it back.`,
      steps: [{ phase: 'EXECUTE', status: 'ok', detail: `Closed tab ${target.id} (saved to recently closed).` }],
    };
  }

  if (intent.kind === 'browser_switch_tab') {
    const kw = intent.siteKeyword || intent.app?.id || intent.rawTarget;
    const existing = findTabBySiteOrTitle(session.id, kw);
    if (existing) {
      activateTab(existing.id);
      return {
        handled: true,
        ok: true,
        verified: true,
        stage: 'executed_verified',
        intent,
        destinationUsed: 'vision_browser',
        browserTabId: existing.id,
        browserAction: 'switch',
        openSection: 'chat_browser',
        summary: `Switched back to your **${existing.title}** tab inside Chat (session preserved).`,
        steps: [{ phase: 'EXECUTE', status: 'ok', detail: `Activated tab ${existing.id}.` }],
      };
    }
    const reopened = reopenLastClosedTab(session.id, kw);
    if (reopened) {
      await navigateTab(reopened.id, reopened.url, { scopeKey, pushHistory: false });
      return {
        handled: true,
        ok: true,
        verified: true,
        stage: 'executed_verified',
        intent,
        destinationUsed: 'vision_browser',
        browserTabId: reopened.id,
        browserAction: 'open',
        openSection: 'chat_browser',
        summary: `Reopened your previously closed **${reopened.title}** tab inside Chat.`,
        steps: [{ phase: 'EXECUTE', status: 'ok', detail: `Restored closed tab ${reopened.id}.` }],
      };
    }
    if (intent.url) {
      return executeViaVisionBrowser(scopeKey, intent, intent.url, `No existing **${intent.rawTarget}** tab was open, so I opened it in a new tab:`);
    }
    return {
      handled: true,
      ok: false,
      verified: false,
      stage: 'failed',
      intent,
      destinationUsed: 'vision_browser',
      summary: `I couldn't find an open or recently closed tab matching **${intent.rawTarget}**.`,
      steps: [{ phase: 'EXECUTE', status: 'warn', detail: `No matching tab for "${kw}".` }],
    };
  }

  if (intent.kind === 'browser_profile_nav') {
    if (!activeTab || activeTab.url === 'vision://newtab') {
      return {
        handled: true,
        ok: false,
        verified: false,
        stage: 'failed',
        intent,
        destinationUsed: 'vision_browser',
        openSection: 'chat_browser',
        summary: 'No website is currently open in the Chat browser panel. Tell me which site to open first (for example, **"Open Instagram"**).',
        steps: [{ phase: 'UNDERSTAND', status: 'warn', detail: 'No active website tab.' }],
      };
    }
    const urlLower = activeTab.url.toLowerCase();
    let profileHint = 'Open your account profile menu inside the signed-in site window.';
    if (urlLower.includes('instagram.com')) {
      profileHint = 'Your **Instagram** tab is active in the Chat browser panel. Opening your personal profile page (`instagram.com/<your-username>/`) requires being signed in inside the persistent Chromium engine (Standalone Windows Electron Browser in `desktop-browser/` or a connected Playwright host).';
    } else if (urlLower.includes('youtube.com')) {
      profileHint = 'Your **YouTube** tab is active. Viewing your personal channel/profile requires signing in inside the persistent Chromium browser window.';
    } else if (urlLower.includes('github.com')) {
      profileHint = 'Your **GitHub** tab is active. Your private profile dashboard requires signing in inside the persistent Chromium browser window.';
    }
    return {
      handled: true,
      ok: true,
      verified: true,
      stage: 'executed_unverified',
      intent,
      destinationUsed: 'vision_browser',
      browserTabId: activeTab.id,
      browserAction: 'switch',
      openSection: 'chat_browser',
      summary: `${profileHint}\n\nSay **"Pause automation"** anytime to take manual control and sign in safely — VISION never stores website passwords or reads your cookies.`,
      steps: [{ phase: 'OBSERVE', status: 'ok', detail: `Active tab: ${activeTab.title} (${activeTab.url}).` }],
    };
  }

  if (intent.kind === 'browser_clear_data') {
    const matchedApp = intent.siteKeyword ? resolveCatalogApp(intent.siteKeyword) : null;
    const origin = matchedApp?.webUrl ?? (intent.siteKeyword && intent.siteKeyword.includes('.') ? `https://${intent.siteKeyword}` : undefined);
    const out = clearWebsiteData(profile.id, origin);
    return {
      handled: true,
      ok: true,
      verified: true,
      stage: 'executed_verified',
      intent,
      destinationUsed: 'vision_browser',
      browserTabId: activeTab?.id,
      browserAction: 'clear_data',
      openSection: 'chat_browser',
      summary: origin
        ? `Cleared saved history (${out.historyRemoved}) and cached snapshot data (${out.tabsCleared}) for **${origin}**, and queued a persistent Chromium cookie/storage wipe on your next desktop/Playwright sync.`
        : `Cleared all saved history (${out.historyRemoved}) and cached tab snapshots (${out.tabsCleared}) for your browser profile, and queued a full persistent Chromium cookie/storage wipe on your next desktop/Playwright sync.`,
      steps: [{ phase: 'EXECUTE', status: 'ok', detail: `Cleared data & flagged Chromium partition wipe (${origin ?? 'all origins'}).` }],
    };
  }

  return null;
}

function buildCompanionCommandPayload(intent: DesktopActionIntent): { actionId: string; inputs: Record<string, unknown> } {
  if (intent.kind === 'open_folder' && intent.folder) {
    return { actionId: 'system.open_folder', inputs: { folder: intent.folder } };
  }
  if (intent.kind === 'switch_window' && intent.app) {
    return { actionId: 'window.focus', inputs: { window: intent.app.id, label: intent.app.label } };
  }
  if (intent.kind === 'screen_inspect') {
    return { actionId: 'system.screenshot', inputs: { target: 'full' } };
  }
  if (intent.kind === 'open_url_search' && intent.url) {
    return {
      actionId: 'browser.open_url',
      inputs: {
        url: intent.url,
        app: intent.app?.id ?? null,
        searchQuery: intent.searchQuery ?? null,
        preferDesktopApp: false,
      },
    };
  }
  return {
    actionId: 'window.open_app',
    inputs: {
      app: intent.app?.id ?? intent.rawTarget,
      label: intent.app?.label ?? intent.rawTarget,
      fallbackUrl: intent.app?.webUrl ?? intent.url ?? null,
    },
  };
}

export async function executeDesktopIntent(
  scopeKey: string,
  message: string,
  options?: { waitTimeoutMs?: number },
): Promise<DesktopExecutionReport> {
  const intent = classifyDesktopActionIntent(message);
  if (!intent) {
    return {
      handled: false,
      ok: false,
      verified: false,
      stage: 'disconnected',
      intent: null,
      destinationUsed: 'none',
      summary: '',
      steps: [],
    };
  }

  // 1. Kill switch guard
  if (isKillSwitchEngaged()) {
    return {
      handled: true,
      ok: false,
      verified: false,
      stage: 'blocked',
      intent,
      destinationUsed: 'none',
      summary: 'Emergency stop kill switch is engaged. Reset it before launching apps or controlling your computer.',
      steps: [{ phase: 'AUTHORISE', status: 'error', detail: 'Kill switch engaged.' }],
    };
  }

  // 1.5 Handle Chat-native browser session & tab follow-up commands directly
  const browserFollowUp = await handleChatBrowserControlIntent(scopeKey, intent);
  if (browserFollowUp) {
    return browserFollowUp;
  }

  const targetUrl = intent.url ?? intent.app?.webUrl ?? null;

  // 2. Explicit VISION Browser destination
  if (intent.destination === 'vision_browser' && targetUrl) {
    return executeViaVisionBrowser(scopeKey, intent, targetUrl);
  }
  if (intent.destination === 'vision_browser' && !targetUrl) {
    return {
      handled: true,
      ok: false,
      verified: false,
      stage: 'failed',
      intent,
      destinationUsed: 'none',
      summary: `**${intent.rawTarget}** is a Windows desktop/system app and doesn't have a web version to open in VISION Browser. Ask to open it on your computer once your Windows Companion Agent is connected.`,
      steps: [{ phase: 'PLAN', status: 'error', detail: `${intent.rawTarget} has no web URL.` }],
    };
  }

  // 3. Try paired & online Windows Companion Bridge first (preferred for real Windows PC control)
  const caps = getLiveControlCapabilities(scopeKey);
  if (caps.windowsCompanion.onlineDevice) {
    const dev = caps.windowsCompanion.onlineDevice;
    const { actionId, inputs } = buildCompanionCommandPayload(intent);
    const queued = queueCompanionCommand({
      scopeKey,
      deviceId: dev.deviceId,
      actionId,
      inputs,
      timeoutMs: Math.max(8_000, options?.waitTimeoutMs ?? 9_000),
    });

    if (!queued.ok) {
      return {
        handled: true,
        ok: false,
        verified: false,
        stage: queued.status === 403 || queued.status === 423 ? 'blocked' : 'failed',
        intent,
        destinationUsed: 'windows_companion',
        summary: `Could not dispatch **${intent.rawTarget}** to **${dev.name}**: ${queued.error}`,
        steps: [{ phase: 'AUTHORISE', status: 'error', detail: queued.error }],
      };
    }

    const settled: CompanionCommandRecord =
      (await waitForCommandSettlement(scopeKey, queued.command.commandId, options?.waitTimeoutMs ?? 7_500)) ??
      getCommandForScope(scopeKey, queued.command.commandId) ??
      queued.command;

    const verified = Boolean(settled.state === 'COMPLETED' && settled.verification?.verified);
    const resultMsg =
      typeof settled.result === 'string'
        ? settled.result
        : settled.result && typeof settled.result === 'object' && typeof (settled.result as { message?: unknown }).message === 'string'
          ? String((settled.result as { message: string }).message)
          : settled.verification?.detail || '';

    const parts: string[] = [];
    if (settled.state === 'COMPLETED') {
      parts.push(
        verified
          ? `Launched & verified **${intent.rawTarget}** on **${dev.name}**${resultMsg ? ` — ${resultMsg}` : '.'}`
          : `Sent **${intent.rawTarget}** to **${dev.name}** and received completion ACK (verification unconfirmed: ${settled.verification?.detail || 'window check not reported'}).`,
      );
    } else if (settled.state === 'FAILED' || settled.state === 'TIMED_OUT' || settled.state === 'CANCELLED') {
      parts.push(
        `Failed to complete **${intent.rawTarget}** on **${dev.name}** (status: **${settled.state}**): ${settled.error || 'No verification response received.'}`,
      );
    } else {
      parts.push(
        `Dispatched **${intent.rawTarget}** to **${dev.name}** (command \`${settled.commandId}\`, status: **${settled.state}**). Waiting for Windows Companion confirmation — I won't mark it completed until your PC verifies it opened.`,
      );
    }

    if (intent.followUpGoal) {
      parts.push(
        `Next step ("${intent.followUpGoal}"): Once **${intent.rawTarget}** is focused on your PC, ask me to read the active window text (read-only) so I can check it safely.`,
      );
    }

    return {
      handled: true,
      ok: settled.state === 'COMPLETED' || settled.state === 'SENT' || settled.state === 'EXECUTING' || settled.state === 'RECEIVED',
      verified,
      stage:
        verified
          ? 'executed_verified'
          : settled.state === 'FAILED' || settled.state === 'TIMED_OUT' || settled.state === 'CANCELLED'
            ? 'failed'
            : 'executed_unverified',
      intent,
      destinationUsed: 'windows_companion',
      commandId: settled.commandId,
      summary: parts.join('\n\n'),
      steps: [
        { phase: 'UNDERSTAND', status: 'ok', detail: `Classified "${intent.kind}" → ${intent.rawTarget}.` },
        { phase: 'EXECUTE', status: settled.state === 'FAILED' ? 'error' : 'ok', detail: `Command ${settled.commandId} sent to ${dev.name} (${settled.state}).` },
        { phase: 'VERIFY', status: verified ? 'ok' : 'warn', detail: settled.verification?.detail || `Device state: ${settled.state}.` },
      ],
    };
  }

  // 4. Try Local Windows PC Agent Daemon (`JARVIS_PC_AGENT_URL` on 127.0.0.1)
  if (caps.localPcDaemon.loopbackOnly) {
    const endpoint =
      intent.kind === 'open_folder'
        ? '/folders/open'
        : intent.kind === 'open_url_search'
          ? '/urls/open'
          : intent.kind === 'switch_window'
            ? '/windows/switch'
            : intent.kind === 'screen_inspect'
              ? '/execute'
              : '/apps/launch';

    const payload =
      intent.kind === 'open_folder'
        ? { folder: intent.folder }
        : intent.kind === 'open_url_search'
          ? { url: targetUrl }
          : intent.kind === 'switch_window'
            ? { window: intent.app?.id ?? intent.rawTarget }
            : intent.kind === 'screen_inspect'
              ? { actionId: 'system.screenshot', inputs: { target: 'full' } }
              : { app: intent.app?.id ?? intent.rawTarget, fallbackUrl: targetUrl };

    const res = await callLocalDaemon(endpoint, payload);
    if (res.reachable) {
      const msg = typeof res.data.message === 'string' ? res.data.message : typeof res.data.detail === 'string' ? res.data.detail : '';
      const verified = Boolean(res.ok && res.data.verified === true);
      if (res.ok) {
        appendAuditChainEntry({
          brain: 'pc_operator',
          actionId: endpoint,
          tier: 'SAFE',
          decision: 'executed',
          inputs: payload,
          resultSummary: msg || `Executed ${intent.rawTarget} via local PC daemon.`,
        });
        return {
          handled: true,
          ok: true,
          verified,
          stage: verified ? 'executed_verified' : 'executed_unverified',
          intent,
          destinationUsed: 'local_pc_daemon',
          summary: verified
            ? `Opened & verified **${intent.rawTarget}** on your Windows computer — ${msg}`
            : `Requested Windows to open **${intent.rawTarget}** (${msg || 'launch signal accepted; window verification pending'}).`,
          steps: [
            { phase: 'UNDERSTAND', status: 'ok', detail: `Classified "${intent.kind}" → ${intent.rawTarget}.` },
            { phase: 'EXECUTE', status: 'ok', detail: `Sent to local PC daemon ${endpoint}.` },
            { phase: 'VERIFY', status: verified ? 'ok' : 'warn', detail: msg || 'Verified flag not returned.' },
          ],
        };
      }
      if (res.status === 401 || res.status === 403 || res.status === 503) {
        return {
          handled: true,
          ok: false,
          verified: false,
          stage: 'failed',
          intent,
          destinationUsed: 'local_pc_daemon',
          summary: `Local Windows PC Agent rejected the request (HTTP ${res.status}): ${msg || 'Check that JARVIS_PC_AGENT_TOKEN matches pc_agent/daemon.py.'}`,
          steps: [{ phase: 'AUTHORISE', status: 'error', detail: `PC Agent HTTP ${res.status}.` }],
        };
      }
    }
  }

  // 5. Fallback for web-capable destinations when destination is 'auto' and no PC Agent is online:
  //    Genuinely open inside Integrated VISION Browser AND honestly report Windows Companion is disconnected.
  if (intent.destination === 'auto' && targetUrl) {
    const companionHint =
      caps.windowsCompanion.status === 'paired_offline'
        ? `Your paired Windows Companion device is currently **offline**, so I couldn't launch a native **${intent.rawTarget}** desktop app on your PC. Instead, I opened it in **VISION Browser**:`
        : `Your Windows Companion Agent isn't connected yet, so I couldn't check for a native desktop app or external browser on your PC. Instead, I opened **${intent.rawTarget}** inside **VISION Browser**:`;
    return executeViaVisionBrowser(scopeKey, intent, targetUrl, companionHint);
  }

  // 6. Honest disconnected state for native-only Windows apps/folders/explicit "on my computer"
  const reason =
    caps.windowsCompanion.status === 'paired_offline'
      ? `Your paired Windows Companion PC is currently **offline**.`
      : `No Windows Companion device is currently paired and connected.`;

  const extraLink = targetUrl ? `\n\nIf you want, say **"Open ${intent.rawTarget} in VISION Browser"** (or open [${targetUrl}](${targetUrl}) directly).` : '';

  return {
    handled: true,
    ok: false,
    verified: false,
    stage: 'disconnected',
    intent,
    destinationUsed: 'none',
    summary: `I can't launch **${intent.rawTarget}** on your Windows computer right now because local control is disconnected. ${reason}\n\nTo enable real Windows app launching and desktop control:\n1. Pair your PC in **Settings → Integrations → Windows Companion** (or run \`pc_agent/daemon.py\` locally on Windows with \`JARVIS_PC_AGENT_TOKEN\`).\n2. Keep the companion agent running so VISION can verify each launched window.${extraLink}`,
    steps: [
      { phase: 'UNDERSTAND', status: 'ok', detail: `Classified "${intent.kind}" → ${intent.rawTarget}.` },
      { phase: 'EXECUTE', status: 'error', detail: 'Windows Companion & local PC daemon disconnected.' },
    ],
  };
}
