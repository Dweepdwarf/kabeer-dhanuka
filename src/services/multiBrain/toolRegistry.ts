import type { ToolCategory, ToolDefinition } from '../../types/multiBrain.ts';

/**
 * Unified Tool Registry declaring genuine runtime availability, permissions,
 * confirmation gates, and honest notes for every tool category in JARVIS.
 */
export function getUnifiedToolRegistry(context?: {
  openRouterConfigured?: boolean;
  visionModelAvailable?: boolean;
  webSearchConfigured?: boolean;
  windowsBridgeConnected?: boolean;
  browserAutomationConnected?: boolean;
  gmailConnected?: boolean;
  whatsappConnected?: boolean;
  ffmpegAvailable?: boolean;
}): ToolDefinition[] {
  const orReady = Boolean(context?.openRouterConfigured);
  const visionReady = Boolean(context?.visionModelAvailable);
  const webReady = Boolean(context?.webSearchConfigured);
  const winReady = Boolean(context?.windowsBridgeConnected);
  const browserReady = Boolean(context?.browserAutomationConnected);
  const gmailReady = Boolean(context?.gmailConnected);
  const whatsappReady = Boolean(context?.whatsappConnected);

  return [
    // Vision tools (connected to real VisionOrchestrator)
    {
      id: 'vision.capture_frame',
      name: 'Capture camera frame',
      category: 'vision',
      purpose: 'Captures a single compressed JPEG snapshot on explicit user request.',
      requiredPermissions: ['camera_opt_in'],
      inputSummary: 'Active webcam stream',
      outputSummary: 'Capped JPEG data URL (<= 4 MB)',
      dependencies: ['Browser MediaDevices API'],
      available: true,
      requiresConfirmation: false,
      statusNote: 'Available on-device when user starts the camera.',
    },
    {
      id: 'vision.detect_objects',
      name: 'Detect & track objects',
      category: 'vision',
      purpose: 'Runs local EfficientDet-Lite0 detection and temporary-ID tracking.',
      requiredPermissions: ['camera_opt_in'],
      inputSummary: 'Live video frame',
      outputSummary: 'Object labels, bboxes, track IDs, movement state',
      dependencies: ['@mediapipe/tasks-vision'],
      available: true,
      requiresConfirmation: false,
      statusNote: 'Available on-device via GPU/CPU fallback.',
    },
    {
      id: 'vision.hand_gestures',
      name: 'Recognise hand gestures',
      category: 'vision',
      purpose: 'Tracks 2 hands (21 landmarks) and classifies 16 static/motion gestures.',
      requiredPermissions: ['camera_opt_in'],
      inputSummary: 'Live video frame',
      outputSummary: 'Hand landmarks, handedness, gesture events',
      dependencies: ['@mediapipe/tasks-vision'],
      available: true,
      requiresConfirmation: false,
      statusNote: 'Available on-device. Gesture actions require explicit opt-in.',
    },
    {
      id: 'vision.ocr',
      name: 'Read document text (OCR)',
      category: 'vision',
      purpose: 'Extracts text, headings, and basic table rows on demand.',
      requiredPermissions: ['camera_opt_in'],
      inputSummary: 'Single captured frame',
      outputSummary: 'Text, confidence, paragraphs, headings',
      dependencies: ['tesseract.js'],
      available: true,
      requiresConfirmation: false,
      statusNote: 'Available on-device (eng / hin / eng+hin). No auto-save.',
    },
    {
      id: 'vision.analyze_image',
      name: 'Analyse image with OpenRouter Vision',
      category: 'vision',
      purpose: 'Sends one snapshot to a verified vision-capable free OpenRouter model.',
      requiredPermissions: ['camera_opt_in', 'cloud_snapshot_consent'],
      inputSummary: 'JPEG/PNG/WebP data URL + question',
      outputSummary: 'Grounded visual description & answers',
      dependencies: ['OpenRouter API key', 'Vision-capable free model'],
      available: orReady && visionReady,
      requiresConfirmation: false,
      statusNote:
        orReady && visionReady
          ? 'Ready via POST /api/vision/analyze.'
          : 'Requires OpenRouter API key and a live vision-capable model (text-only models are rejected).',
    },

    // Creative tools
    {
      id: 'creative.storyboard',
      name: 'Creative direction & storyboards',
      category: 'creative',
      purpose: 'Produces visual concepts, palettes, layouts, scripts, and refined prompts.',
      requiredPermissions: [],
      inputSummary: 'Creative brief',
      outputSummary: 'Structured creative plan & prompt',
      dependencies: ['OpenRouter API key'],
      available: orReady,
      requiresConfirmation: false,
      statusNote: orReady ? 'Available via Creative Director Brain.' : 'Requires OpenRouter API key.',
    },
    {
      id: 'creative.ffmpeg_edit',
      name: 'Local FFmpeg video & audio editor',
      category: 'creative',
      purpose: 'Trims, concatenates, reframes (16:9 / 9:16 / 1:1), normalizes audio, compresses, and verifies output media locally.',
      requiredPermissions: ['local_media_workspace'],
      inputSummary: 'Project media clip + edit recipe',
      outputSummary: 'Verified MP4/MP3/WAV export with ffprobe metadata',
      dependencies: ['Local FFmpeg / ffprobe'],
      available: Boolean(context?.ffmpegAvailable ?? true),
      requiresConfirmation: false,
      statusNote: context?.ffmpegAvailable === false
        ? 'FFmpeg binary not detected on host.'
        : 'Live locally via FFmpeg & ffprobe (no cloud rendering fees).',
    },

    // Development tools
    {
      id: 'dev.inspect_repo',
      name: 'Code review & debugging advice',
      category: 'development',
      purpose: 'Analyses pasted code snippets, stack traces, and architectural specs.',
      requiredPermissions: [],
      inputSummary: 'Code or error details',
      outputSummary: 'Diagnosis, refactor plan, code patches',
      dependencies: ['OpenRouter API key'],
      available: orReady,
      requiresConfirmation: false,
      statusNote: orReady ? 'Available via Coding Brain.' : 'Requires OpenRouter API key.',
    },
    {
      id: 'dev.edit_file',
      name: 'Modify workspace files',
      category: 'development',
      purpose: 'Applies authorized edits to local project files.',
      requiredPermissions: ['workspace_write', 'user_confirmation'],
      inputSummary: 'File path + diff',
      outputSummary: 'Updated file status',
      dependencies: ['Native desktop companion bridge'],
      available: winReady,
      requiresConfirmation: true,
      statusNote: winReady
        ? 'Connected via native companion.'
        : 'Requires native Windows desktop companion (Tauri 2 / Electron).',
    },
    {
      id: 'dev.run_tests',
      name: 'Execute automated tests',
      category: 'development',
      purpose: 'Runs repository unit/integration tests and returns output.',
      requiredPermissions: ['shell_execute', 'user_confirmation'],
      inputSummary: 'Test command',
      outputSummary: 'Pass/fail report',
      dependencies: ['Native desktop companion bridge'],
      available: winReady,
      requiresConfirmation: true,
      statusNote: winReady
        ? 'Connected via native companion.'
        : 'Requires native Windows desktop companion or CI runner.',
    },

    // Research tools
    {
      id: 'research.web_search',
      name: 'Live web search',
      category: 'research',
      purpose: 'Queries the public web for up-to-date facts and citations.',
      requiredPermissions: ['external_network'],
      inputSummary: 'Search query',
      outputSummary: 'Verified result snippets & URLs',
      dependencies: ['Search API / browsing plugin'],
      available: webReady,
      requiresConfirmation: false,
      statusNote: webReady
        ? 'Connected.'
        : 'Not connected yet. Research Brain synthesizes from provided context and flags live lookup as unavailable.',
    },
    {
      id: 'research.fetch_url',
      name: 'Read webpage content',
      category: 'research',
      purpose: 'Fetches and extracts readable content from an approved URL.',
      requiredPermissions: ['external_network'],
      inputSummary: 'HTTPS URL',
      outputSummary: 'Extracted article summary',
      dependencies: ['Server browsing proxy'],
      available: webReady,
      requiresConfirmation: false,
      statusNote: webReady ? 'Connected.' : 'Requires connecting a browsing service.',
    },

    // Computer operations tools
    {
      id: 'computer.in_app_nav',
      name: 'In-app JARVIS controls',
      category: 'computer',
      purpose: 'Switches tabs, adjusts camera/voice controls, and cancels tasks.',
      requiredPermissions: [],
      inputSummary: 'Validated UI action',
      outputSummary: 'Applied state update',
      dependencies: ['JARVIS UI runtime'],
      available: true,
      requiresConfirmation: false,
      statusNote: 'Available for safe reversible in-app operations.',
    },
    {
      id: 'computer.windows_shell',
      name: 'Windows desktop control',
      category: 'computer',
      purpose: 'Launches apps, manages windows, keyboard/mouse, and local files.',
      requiredPermissions: ['native_os_bridge', 'user_confirmation'],
      inputSummary: 'Approved desktop action',
      outputSummary: 'Execution result',
      dependencies: ['Tauri 2 / Electron native companion'],
      available: winReady,
      requiresConfirmation: true,
      statusNote: winReady
        ? 'Connected via desktop companion.'
        : 'Requires native Windows desktop companion. Browser tabs cannot control Windows OS directly.',
    },
    {
      id: 'computer.browser_automation',
      name: 'Browser & website automation',
      category: 'computer',
      purpose: 'Navigates sites, extracts content, and fills approved forms via Playwright.',
      requiredPermissions: ['playwright_host', 'user_confirmation'],
      inputSummary: 'Target URL & workflow',
      outputSummary: 'Verified page state',
      dependencies: ['Local Playwright automation host'],
      available: browserReady,
      requiresConfirmation: true,
      statusNote: browserReady
        ? 'Connected via Playwright host.'
        : 'Requires local Playwright automation host; never simulates website actions.',
    },

    // Communication tools
    {
      id: 'communication.gmail_read',
      name: 'Read & search Gmail',
      category: 'communication',
      purpose: 'Searches inbox, retrieves messages by sender, and summarises threads.',
      requiredPermissions: ['gmail_oauth_read'],
      inputSummary: 'Gmail search query',
      outputSummary: 'Matching email metadata & snippets',
      dependencies: ['Google OAuth (Gmail)'],
      available: gmailReady,
      requiresConfirmation: false,
      statusNote: gmailReady
        ? 'Connected via Google sign-in.'
        : 'Requires authorizing Gmail access (client-side Google sign-in).',
    },
    {
      id: 'communication.gmail_send',
      name: 'Draft & send Gmail',
      category: 'communication',
      purpose: 'Prepares drafts and sends emails strictly after explicit user confirmation.',
      requiredPermissions: ['gmail_oauth_send', 'user_confirmation'],
      inputSummary: 'Recipient, subject, body',
      outputSummary: 'Draft or sent message ID',
      dependencies: ['Google OAuth (Gmail)'],
      available: gmailReady,
      requiresConfirmation: true,
      statusNote: gmailReady
        ? 'Ready with mandatory send confirmation.'
        : 'Requires authorizing Gmail access. Always waits for explicit confirmation before sending.',
    },
    {
      id: 'communication.whatsapp',
      name: 'WhatsApp messaging',
      category: 'communication',
      purpose: 'Prepares authorized replies and messages via WhatsApp Business Platform API or supported desktop host.',
      requiredPermissions: ['whatsapp_api_or_host', 'user_confirmation'],
      inputSummary: 'Contact & approved message',
      outputSummary: 'Delivery receipt',
      dependencies: ['WhatsApp Business API credentials or native host'],
      available: whatsappReady,
      requiresConfirmation: true,
      statusNote: whatsappReady
        ? 'Connected.'
        : 'Requires WhatsApp Business Platform eligibility & credentials (or authorized desktop host). Unofficial automation is not used.',
    },

    // Memory tools
    {
      id: 'memory.retrieve',
      name: 'Retrieve authorized memory',
      category: 'memory',
      purpose: 'Fetches relevant personal, project, preference, and knowledge context.',
      requiredPermissions: ['memory_read'],
      inputSummary: 'Query & workspace scope',
      outputSummary: 'Ranked authorized memory records',
      dependencies: ['Local SQLite / optional Neon PostgreSQL'],
      available: true,
      requiresConfirmation: false,
      statusNote: 'Live offline-first via existing hybrid memory engine.',
    },
    {
      id: 'memory.save_approved',
      name: 'Save approved memory',
      category: 'memory',
      purpose: 'Stores user-approved preferences, facts, and explicit excerpts.',
      requiredPermissions: ['memory_write'],
      inputSummary: 'Structured memory record',
      outputSummary: 'Saved record ID',
      dependencies: ['Local SQLite / optional Neon PostgreSQL'],
      available: true,
      requiresConfirmation: false,
      statusNote: 'Sensitive details are gated for explicit confirmation.',
    },
    {
      id: 'memory.update_project',
      name: 'Update project continuity',
      category: 'memory',
      purpose: 'Tracks requirements, decisions, tasks, and progress across sessions.',
      requiredPermissions: ['memory_write'],
      inputSummary: 'Project update payload',
      outputSummary: 'Updated project version',
      dependencies: ['Local SQLite / optional Neon PostgreSQL'],
      available: true,
      requiresConfirmation: false,
      statusNote: 'Live across all specialist brains.',
    },
  ];
}

export function groupToolsByCategory(tools: ToolDefinition[]): Record<ToolCategory, ToolDefinition[]> {
  const grouped: Record<ToolCategory, ToolDefinition[]> = {
    vision: [],
    creative: [],
    development: [],
    research: [],
    computer: [],
    communication: [],
    memory: [],
  };
  for (const t of tools) grouped[t.category].push(t);
  return grouped;
}
