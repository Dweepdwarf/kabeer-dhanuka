/**
 * JARVIS Phase 2 — Extensible Fast-Path Voice Command Engine (No LLM).
 *
 * Executes in < 5 ms (target budget: < 100 ms), handles English, Hindi,
 * Hinglish, romanized Urdu, and Assamese mixes, and exposes a clean plugin
 * registry so Phase 4 can attach native Windows OS handlers.
 */

export type FastPathCommandCategory =
  | 'time'
  | 'date'
  | 'timer'
  | 'volume'
  | 'brightness'
  | 'mute'
  | 'media'
  | 'open_app'
  | 'screenshot'
  | 'offline'
  | 'sphere_zoom'
  | 'sphere_color'
  | 'sphere_reset'
  | 'stop'
  | 'custom';

export interface FastPathCommandResult {
  matched: boolean;
  id: string;
  category: FastPathCommandCategory;
  params: Record<string, string | number | boolean | undefined>;
  replyText: string;
  action: {
    type: string;
    [key: string]: unknown;
  };
  confidence: number;
  execMs: number;
  desktopOnly?: boolean;
}

export interface FastPathCommandHandler {
  id: string;
  category: FastPathCommandCategory;
  priority: number;
  match: (normalized: string, raw: string) => Omit<FastPathCommandResult, 'matched' | 'execMs'> | null;
}

const CSS_COLORS: Record<string, string> = {
  crimson: '#DC143C',
  red: '#EF4444',
  lal: '#EF4444',
  laal: '#EF4444',
  scarlet: '#FF2400',
  ruby: '#E0115F',
  blue: '#3B82F6',
  neela: '#3B82F6',
  nila: '#3B82F6',
  navy: '#1E3A8A',
  azure: '#007FFF',
  cyan: '#06B6D4',
  teal: '#14B8A6',
  green: '#22C55E',
  hara: '#22C55E',
  emerald: '#10B981',
  gold: '#F59E0B',
  yellow: '#EAB308',
  peela: '#EAB308',
  amber: '#F59E0B',
  orange: '#F97316',
  violet: '#7C3AED',
  purple: '#9333EA',
  magenta: '#D946EF',
  pink: '#EC4899',
  silver: '#CBD5E1',
  white: '#F8FAFC',
  safed: '#F8FAFC',
  obsidian: '#2E1065',
  indigo: '#4F46E5',
};

const APP_ALIASES: Record<string, string> = {
  chrome: 'Google Chrome',
  browser: 'Browser',
  vscode: 'VS Code',
  'vs code': 'VS Code',
  code: 'VS Code',
  spotify: 'Spotify',
  discord: 'Discord',
  terminal: 'Terminal',
  powershell: 'PowerShell',
  cmd: 'Command Prompt',
  notepad: 'Notepad',
  calculator: 'Calculator',
  calc: 'Calculator',
  explorer: 'File Explorer',
  files: 'File Explorer',
  settings: 'Settings',
  whatsapp: 'WhatsApp',
  instagram: 'Instagram',
  youtube: 'YouTube',
};

const registry: FastPathCommandHandler[] = [];

export function registerFastPathCommand(handler: FastPathCommandHandler): void {
  const idx = registry.findIndex((h) => h.id === handler.id);
  if (idx >= 0) registry[idx] = handler;
  else registry.push(handler);
  registry.sort((a, b) => b.priority - a.priority);
}

export function listFastPathCommands(): Array<{ id: string; category: FastPathCommandCategory; priority: number }> {
  return registry.map((h) => ({ id: h.id, category: h.category, priority: h.priority }));
}

function normalizeText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(hey |ok |okay |hello |yo |suno |arey )?(vision|jarvis)[\s,.:!?-]*/i, '')
    .replace(/[?.!,।]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPercent(text: string): number | null {
  const m = /\b(\d{1,3})\s*(%|percent|pratishat)?\b/i.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return n;
}

function parseTimerDuration(text: string): { seconds: number; label: string } | null {
  const m = /\b(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|minute|ghanta|min)\b/i.exec(text);
  if (!m) return null;
  const value = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (!Number.isFinite(value) || value <= 0) return null;
  if (unit.startsWith('h') || unit.startsWith('ghanta')) {
    return { seconds: Math.round(value * 3600), label: `${value} hour${value === 1 ? '' : 's'}` };
  }
  if (unit.startsWith('m')) {
    return { seconds: Math.round(value * 60), label: `${value} minute${value === 1 ? '' : 's'}` };
  }
  return { seconds: Math.round(value), label: `${value} second${value === 1 ? '' : 's'}` };
}

function installDefaultCommands(): void {
  // GLOBAL KILL SWITCH (absolute highest priority)
  registerFastPathCommand({
    id: 'core.kill_switch',
    category: 'stop',
    priority: 110,
    match: (n) => {
      if (/\b(kill switch|emergency stop|abort everything|halt everything|panic stop|emergency halt)\b/i.test(n)) {
        return {
          id: 'core.kill_switch',
          category: 'stop',
          params: { killSwitch: true },
          replyText: 'Kill switch engaged. All automation, macros, and active tasks halted.',
          action: { type: 'kill_switch' },
          confidence: 1.0,
        };
      }
      return null;
    },
  });

  // STOP / BARGE-IN (highest priority)
  registerFastPathCommand({
    id: 'core.stop',
    category: 'stop',
    priority: 100,
    match: (n) => {
      if (/^(stop|halt|be quiet|quiet|shut up|cancel|abort|ruko|band karo|chup|tham jao|rok do|band koro|bas)$/i.test(n)) {
        return {
          id: 'core.stop',
          category: 'stop',
          params: {},
          replyText: 'Stopped.',
          action: { type: 'stop' },
          confidence: 0.99,
        };
      }
      return null;
    },
  });

  // GO OFFLINE / SLEEP
  registerFastPathCommand({
    id: 'core.offline',
    category: 'offline',
    priority: 95,
    match: (n) => {
      if (/\b(go offline|go to sleep|sleep mode|standby|stand by|so jao|offline jao|rest mode|sleep now)\b/i.test(n)) {
        return {
          id: 'core.offline',
          category: 'offline',
          params: { mode: 'offline' },
          replyText: 'Switching to offline mode. Local memory stays active.',
          action: { type: 'offline_mode', offline: true },
          confidence: 0.97,
        };
      }
      return null;
    },
  });

  // GO ONLINE
  registerFastPathCommand({
    id: 'core.online',
    category: 'offline',
    priority: 94,
    match: (n) => {
      if (/\b(go online|back online|connect online|resume online|online jao|reconnect)\b/i.test(n)) {
        return {
          id: 'core.online',
          category: 'offline',
          params: { mode: 'online' },
          replyText: 'Back online. Syncing memories.',
          action: { type: 'offline_mode', offline: false },
          confidence: 0.97,
        };
      }
      return null;
    },
  });

  // FORGET THAT (tombstones last-mentioned memory)
  registerFastPathCommand({
    id: 'core.forget_last',
    category: 'custom',
    priority: 93,
    match: (n) => {
      if (/^(forget that|forget the last thing|delete that memory|erase that|bhool jao|wo bhool jao)$/i.test(n)) {
        return {
          id: 'core.forget_last',
          category: 'custom',
          params: { operation: 'forget_last' },
          replyText: 'Forgetting the last mentioned memory.',
          action: { type: 'memory_forget_last' },
          confidence: 0.97,
        };
      }
      return null;
    },
  });

  // TIME (EN + HI + UR + AS)
  registerFastPathCommand({
    id: 'core.time',
    category: 'time',
    priority: 90,
    match: (n) => {
      if (
        /^(what('?s| is) the )?(current )?time( now| please)?$/i.test(n) ||
        /^what time is it( now| please)?$/i.test(n) ||
        /^(tell me )?the time$/i.test(n) ||
        /^time( kya hai| batao| please)?$/i.test(n) ||
        /\b(samay kya|waqt kya|kitna baj|kitne baje|koto bajise|somoy koto|abhi kya time)\b/i.test(n)
      ) {
        const formatted = new Date().toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        });
        return {
          id: 'core.time',
          category: 'time',
          params: { formatted },
          replyText: `It is ${formatted}.`,
          action: { type: 'time', value: formatted },
          confidence: 0.98,
        };
      }
      return null;
    },
  });

  // DATE (EN + HI + UR)
  registerFastPathCommand({
    id: 'core.date',
    category: 'date',
    priority: 88,
    match: (n) => {
      if (
        /^(what('?s| is) (the |today'?s )?)?date( today| please)?$/i.test(n) ||
        /^what day is it( today)?$/i.test(n) ||
        /\b(aaj ki tarikh|aaj kaun si date|tarikh kya hai|today date|date batao|aaj kya din)\b/i.test(n)
      ) {
        const formatted = new Date().toLocaleDateString('en-US', {
          weekday: 'long',
          month: 'long',
          day: 'numeric',
        });
        return {
          id: 'core.date',
          category: 'date',
          params: { formatted },
          replyText: `Today is ${formatted}.`,
          action: { type: 'date', value: formatted },
          confidence: 0.96,
        };
      }
      return null;
    },
  });

  // TIMER
  registerFastPathCommand({
    id: 'core.timer',
    category: 'timer',
    priority: 86,
    match: (n) => {
      if (/\b(cancel|clear|delete|stop)\b.*\btimer\b/i.test(n)) {
        return {
          id: 'core.timer',
          category: 'timer',
          params: { operation: 'cancel' },
          replyText: 'Timer cancelled.',
          action: { type: 'timer_cancel' },
          confidence: 0.95,
        };
      }
      if (/\btimer\b|\balarm\b|\bremind me in\b|\bcountdown\b/i.test(n)) {
        const parsed = parseTimerDuration(n);
        if (parsed) {
          return {
            id: 'core.timer',
            category: 'timer',
            params: { operation: 'start', seconds: parsed.seconds, label: parsed.label },
            replyText: `Timer set for ${parsed.label}.`,
            action: { type: 'timer_start', seconds: parsed.seconds, label: parsed.label },
            confidence: 0.96,
          };
        }
      }
      return null;
    },
  });

  // MUTE / UNMUTE
  registerFastPathCommand({
    id: 'core.mute',
    category: 'mute',
    priority: 85,
    match: (n) => {
      if (/\b(unmute|awaaz chalu|awaz chalu|sound on|volume on)\b/i.test(n)) {
        return {
          id: 'core.mute',
          category: 'mute',
          params: { muted: false },
          replyText: 'Audio unmuted.',
          action: { type: 'mute', muted: false },
          confidence: 0.96,
          desktopOnly: true,
        };
      }
      if (/\b(mute|awaaz band|awaz band|sound off|silence audio|chup karo audio)\b/i.test(n)) {
        return {
          id: 'core.mute',
          category: 'mute',
          params: { muted: true },
          replyText: 'Audio muted.',
          action: { type: 'mute', muted: true },
          confidence: 0.96,
          desktopOnly: true,
        };
      }
      return null;
    },
  });

  // VOLUME
  registerFastPathCommand({
    id: 'core.volume',
    category: 'volume',
    priority: 84,
    match: (n) => {
      if (/\b(volume|awaaz|awaz|sound|audio)\b/i.test(n)) {
        const pct = extractPercent(n);
        if (pct !== null && /\b(set|to|kar|karo|at)\b/i.test(n)) {
          return {
            id: 'core.volume',
            category: 'volume',
            params: { mode: 'set', value: pct },
            replyText: `Volume set to ${pct} percent.`,
            action: { type: 'volume', mode: 'set', value: pct },
            confidence: 0.95,
            desktopOnly: true,
          };
        }
        if (/\b(up|increase|raise|higher|louder|badhao|badha|tez|jyada|boshi)\b/i.test(n)) {
          return {
            id: 'core.volume',
            category: 'volume',
            params: { mode: 'up', delta: 10 },
            replyText: 'Volume up.',
            action: { type: 'volume', mode: 'up', delta: 10 },
            confidence: 0.94,
            desktopOnly: true,
          };
        }
        if (/\b(down|decrease|lower|quieter|softer|kam|dheere|ghatao|kom)\b/i.test(n)) {
          return {
            id: 'core.volume',
            category: 'volume',
            params: { mode: 'down', delta: 10 },
            replyText: 'Volume down.',
            action: { type: 'volume', mode: 'down', delta: 10 },
            confidence: 0.94,
            desktopOnly: true,
          };
        }
      }
      return null;
    },
  });

  // BRIGHTNESS
  registerFastPathCommand({
    id: 'core.brightness',
    category: 'brightness',
    priority: 83,
    match: (n) => {
      if (/\b(brightness|roshni|screen light|display brightness)\b/i.test(n)) {
        const pct = extractPercent(n);
        if (pct !== null) {
          return {
            id: 'core.brightness',
            category: 'brightness',
            params: { mode: 'set', value: pct },
            replyText: `Brightness set to ${pct} percent.`,
            action: { type: 'brightness', mode: 'set', value: pct },
            confidence: 0.95,
            desktopOnly: true,
          };
        }
        if (/\b(up|increase|raise|higher|brighter|badhao|badha|jyada)\b/i.test(n)) {
          return {
            id: 'core.brightness',
            category: 'brightness',
            params: { mode: 'up', delta: 15 },
            replyText: 'Brightness increased.',
            action: { type: 'brightness', mode: 'up', delta: 15 },
            confidence: 0.94,
            desktopOnly: true,
          };
        }
        if (/\b(down|decrease|lower|dim|dimmer|kam|ghatao|kom)\b/i.test(n)) {
          return {
            id: 'core.brightness',
            category: 'brightness',
            params: { mode: 'down', delta: 15 },
            replyText: 'Brightness lowered.',
            action: { type: 'brightness', mode: 'down', delta: 15 },
            confidence: 0.94,
            desktopOnly: true,
          };
        }
      }
      return null;
    },
  });

  // PLAY / PAUSE MEDIA
  registerFastPathCommand({
    id: 'core.media',
    category: 'media',
    priority: 82,
    match: (n) => {
      if (/^(pause|pause music|music pause|gaana roko|roko gaana|pause playback|pause video)$/i.test(n)) {
        return {
          id: 'core.media',
          category: 'media',
          params: { state: 'pause' },
          replyText: 'Paused.',
          action: { type: 'media', state: 'pause' },
          confidence: 0.95,
          desktopOnly: true,
        };
      }
      if (/^(play|resume|play music|music chalu|gaana bajao|resume music|resume playback)$/i.test(n)) {
        return {
          id: 'core.media',
          category: 'media',
          params: { state: 'play' },
          replyText: 'Playing.',
          action: { type: 'media', state: 'play' },
          confidence: 0.95,
          desktopOnly: true,
        };
      }
      return null;
    },
  });

  // SCREENSHOT
  registerFastPathCommand({
    id: 'core.screenshot',
    category: 'screenshot',
    priority: 81,
    match: (n) => {
      if (/\b(take a? ?screenshot|screenshot|capture screen|screen capture|screen shot lo|screenshot lo)\b/i.test(n)) {
        return {
          id: 'core.screenshot',
          category: 'screenshot',
          params: {},
          replyText: 'Screenshot captured.',
          action: { type: 'screenshot' },
          confidence: 0.96,
          desktopOnly: true,
        };
      }
      return null;
    },
  });

  // OPEN APP
  registerFastPathCommand({
    id: 'core.open_app',
    category: 'open_app',
    priority: 80,
    match: (n) => {
      const m = /^(?:open|launch|start|kholo)\s+(.+)$/i.exec(n) ?? /^(.+?)\s+(?:kholo|khol do|open karo)$/i.exec(n);
      if (!m) return null;
      const target = m[1].replace(/\b(the|app|application)\b/gi, '').trim().toLowerCase();
      if (!target) return null;
      const resolved = APP_ALIASES[target];
      if (!resolved && !/^(chrome|browser|code|vscode|spotify|discord|terminal|notepad|calculator|explorer|settings|youtube|instagram|whatsapp)$/i.test(target)) {
        // Still allow explicit short app names with slightly lower confidence
        if (target.split(' ').length > 2) return null;
      }
      const appName = resolved ?? (target.charAt(0).toUpperCase() + target.slice(1));
      return {
        id: 'core.open_app',
        category: 'open_app',
        params: { app: appName },
        replyText: `Opening ${appName}.`,
        action: { type: 'open_app', app: appName },
        confidence: resolved ? 0.95 : 0.82,
        desktopOnly: appName !== 'Settings',
      };
    },
  });

  // SPHERE ZOOM
  registerFastPathCommand({
    id: 'core.sphere_zoom',
    category: 'sphere_zoom',
    priority: 78,
    match: (n) => {
      if (/\b(zoom in|closer|come closer|paas aao|bada karo|bada koro)\b/i.test(n)) {
        return {
          id: 'core.sphere_zoom',
          category: 'sphere_zoom',
          params: { direction: 'in', amount: 0.22 },
          replyText: 'Zooming in.',
          action: { type: 'sphere_zoom', direction: 'in', amount: 0.22 },
          confidence: 0.96,
        };
      }
      if (/\b(zoom out|step back|further back|door jao|chhota karo)\b/i.test(n)) {
        return {
          id: 'core.sphere_zoom',
          category: 'sphere_zoom',
          params: { direction: 'out', amount: 0.22 },
          replyText: 'Zooming out.',
          action: { type: 'sphere_zoom', direction: 'out', amount: 0.22 },
          confidence: 0.96,
        };
      }
      if (/\b(reset zoom|default zoom)\b/i.test(n)) {
        return {
          id: 'core.sphere_zoom',
          category: 'sphere_zoom',
          params: { direction: 'reset', amount: 0 },
          replyText: 'Zoom reset.',
          action: { type: 'sphere_zoom', direction: 'reset', amount: 0 },
          confidence: 0.95,
        };
      }
      return null;
    },
  });

  // SPHERE RESET
  registerFastPathCommand({
    id: 'core.sphere_reset',
    category: 'sphere_reset',
    priority: 76,
    match: (n) => {
      if (/\b(reset|restore)\b.*\b(sphere|color|colour|palette|default)\b/i.test(n)) {
        return {
          id: 'core.sphere_reset',
          category: 'sphere_reset',
          params: {},
          replyText: 'Sphere reset to default.',
          action: { type: 'sphere_reset' },
          confidence: 0.96,
        };
      }
      return null;
    },
  });

  // SPHERE COLOR (EN + HI + hex + rgb)
  registerFastPathCommand({
    id: 'core.sphere_color',
    category: 'sphere_color',
    priority: 75,
    match: (n, raw) => {
      const hasIntent = /\b(turn|change|make|set|color|colour|sphere|rang|karo|koro|paint|shift)\b/i.test(n);
      if (!hasIntent && !/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(n)) return null;

      const colors: string[] = [];
      const labels: string[] = [];

      const hexMatches = raw.match(/#([0-9a-f]{3}|[0-9a-f]{6})\b/gi);
      if (hexMatches) {
        for (const h of hexMatches) {
          colors.push(h.toUpperCase());
          labels.push(h.toUpperCase());
        }
      }

      for (const [name, hex] of Object.entries(CSS_COLORS)) {
        if (new RegExp(`\\b${name}\\b`, 'i').test(n) && !colors.includes(hex)) {
          colors.push(hex);
          labels.push(name);
        }
      }

      if (colors.length === 0) return null;
      return {
        id: 'core.sphere_color',
        category: 'sphere_color',
        params: { colors: colors.join(','), label: labels.join(' to ') },
        replyText: `Shifting to ${labels.join(' and ')}.`,
        action: { type: 'sphere_color', colors, label: labels.join(' to '), isGradient: colors.length > 1 },
        confidence: 0.95,
      };
    },
  });
}

installDefaultCommands();

export function matchFastPathCommand(rawText: string): FastPathCommandResult {
  const t0 = performance.now();
  const normalized = normalizeText(rawText);
  if (!normalized) {
    return {
      matched: false,
      id: 'none',
      category: 'custom',
      params: {},
      replyText: '',
      action: { type: 'none' },
      confidence: 0,
      execMs: Number((performance.now() - t0).toFixed(3)),
    };
  }

  for (const handler of registry) {
    const hit = handler.match(normalized, rawText);
    if (hit) {
      return {
        matched: true,
        ...hit,
        execMs: Number((performance.now() - t0).toFixed(3)),
      };
    }
  }

  return {
    matched: false,
    id: 'none',
    category: 'custom',
    params: {},
    replyText: '',
    action: { type: 'none' },
    confidence: 0,
    execMs: Number((performance.now() - t0).toFixed(3)),
  };
}
