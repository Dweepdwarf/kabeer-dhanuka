/**
 * VISION — Real Tool Calling Schema & Validated Executor.
 *
 * Connects Nemotron 3.5 Super VL's OpenAI-compatible function calling directly
 * to VISION's real backend services and safety policies.
 *
 * Rules:
 * - Strict argument validation before execution.
 * - Permission & risk-tier gating (SAFE / ASK / BLOCKED).
 * - Sensitive actions (sending messages, deleting files, consequential OS changes)
 *   require explicit user confirmation.
 * - Prompt-injection scanning on tool outputs.
 * - Never fakes success when an external host/API/service is unavailable.
 */

import { evaluateDeterministicMath } from './multiBrain/mathTool.ts';
import { searchMemoriesSemantic } from './memory/localEmbeddings.ts';
import { scanForForbiddenSecrets } from './memory/piiGuard.ts';
import { createP3Memory, listP3Memories } from '../db/phase3Store.ts';
import { guardUntrustedData } from './pcControl/policyEngine.ts';
import { executeOsAction, OS_TOOL_REGISTRY } from './pcControl/osActionRegistry.ts';
import { getLiveControlCapabilities } from './pcControl/appLaunchService.ts';
import {
  previewAutoSortDownloads,
  previewDeleteOlderThan,
  searchFilesNatural,
} from './pcControl/fileIntelligence.ts';
import { getLiveSystemMetrics } from './pcControl/systemMonitor.ts';
import { logAuditEvent } from './latencyProfiler.ts';
import { buildGoogleSearchUrl, isGoogleCseConfigured, performWebSearch } from './research/webSearchService.ts';
import {
  DEV_TOOL_NAMES,
  executeDevTool,
  getDevToolReadinessReport,
  type DevToolName,
} from './evolution/devTools.ts';

export interface OpenAiToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, unknown>;
      required?: string[];
      additionalProperties?: boolean;
    };
  };
}

export interface VisionToolMetadata {
  name: string;
  category: 'math' | 'memory' | 'pc' | 'files' | 'system' | 'research' | 'browser' | 'calendar' | 'document' | 'development';
  description: string;
  riskTier: 'SAFE' | 'ASK' | 'BLOCKED';
  requiresConfirmation: boolean;
  available: boolean;
  availabilityNote: string;
  allowedBrains: string[];
  schema: OpenAiToolDefinition;
}

export interface VisionToolExecutionResult {
  ok: boolean;
  tool: string;
  status: 'executed' | 'requires_confirmation' | 'unavailable' | 'validation_error' | 'blocked' | 'error';
  riskTier: 'SAFE' | 'ASK' | 'BLOCKED';
  requiresConfirmation?: boolean;
  confirmationId?: string | null;
  result?: unknown;
  error?: string;
  promptInjectionDetected?: boolean;
}

function getToolCatalog(scopeKey = 'local_workspace'): VisionToolMetadata[] {
  const controlCaps = getLiveControlCapabilities(scopeKey);
  const pcAgentConnected =
    controlCaps.windowsCompanion.status === 'connected' ||
    controlCaps.localPcDaemon.loopbackOnly ||
    Boolean((process.env.JARVIS_WINDOWS_HOST_URL ?? '').trim());
  const playwrightConnected = Boolean((process.env.JARVIS_PLAYWRIGHT_HOST_URL ?? '').trim());

  return [
    {
      name: 'math_evaluate',
      category: 'math',
      description: 'Safely evaluate deterministic arithmetic or numeric expressions.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      available: true,
      availabilityNote: 'Live locally (deterministic math parser).',
      allowedBrains: ['math_data', 'deep_reasoner', 'fast_chat', 'tutor', 'coder', 'planner'],
      schema: {
        type: 'function',
        function: {
          name: 'math_evaluate',
          description: 'Evaluate a mathematical expression accurately (e.g. "25 * 48", "(120 / 8) + 15").',
          parameters: {
            type: 'object',
            properties: {
              expression: { type: 'string', description: 'Math expression to evaluate.' },
            },
            required: ['expression'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'memory_retrieve',
      category: 'memory',
      description: 'Search relevant persistent memories using local semantic retrieval.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      available: true,
      availabilityNote: 'Live locally via SQLite semantic index.',
      allowedBrains: [
        'fast_chat', 'deep_reasoner', 'coder', 'debugger', 'researcher', 'summarizer',
        'writer', 'psychologist', 'sociologist', 'tutor', 'math_data', 'memory_keeper', 'planner', 'translator',
      ],
      schema: {
        type: 'function',
        function: {
          name: 'memory_retrieve',
          description: 'Retrieve the top relevant stored memories for the current query. Do not dump all memories.',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'Semantic search query.' },
              topK: { type: 'number', description: 'Number of memories to return (1-8).' },
            },
            required: ['query'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'memory_save',
      category: 'memory',
      description: 'Save a non-secret user preference, project decision, or fact into persistent memory.',
      riskTier: 'ASK',
      requiresConfirmation: false,
      available: true,
      availabilityNote: 'Live locally with PII/secret blocking guard.',
      allowedBrains: ['memory_keeper', 'fast_chat', 'planner', 'writer', 'tutor'],
      schema: {
        type: 'function',
        function: {
          name: 'memory_save',
          description: 'Save an important fact, preference, or decision to persistent memory. Secrets are automatically blocked.',
          parameters: {
            type: 'object',
            properties: {
              content: { type: 'string', description: 'Concise factual memory to store.' },
              memoryType: {
                type: 'string',
                enum: ['preference', 'fact', 'project', 'instruction', 'task'],
                description: 'Category of memory.',
              },
              privacyLevel: {
                type: 'string',
                enum: ['public', 'personal', 'private'],
                description: 'Sensitivity tag.',
              },
            },
            required: ['content'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'file_search',
      category: 'files',
      description: 'Search files inside the authorized sandbox directory by natural query.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      available: true,
      availabilityNote: 'Live inside authorized sandbox root only.',
      allowedBrains: ['pc_operator', 'ocr_docs', 'researcher', 'planner', 'coder', 'debugger'],
      schema: {
        type: 'function',
        function: {
          name: 'file_search',
          description: 'Search for files inside the authorized file sandbox.',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'Filename or keyword to search for.' },
            },
            required: ['query'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'file_preview_delete',
      category: 'files',
      description: 'Generate a dry-run preview plan for deleting old files (never deletes without confirmation).',
      riskTier: 'ASK',
      requiresConfirmation: true,
      available: true,
      availabilityNote: 'Dry-run preview only; deletion strictly requires user confirmation.',
      allowedBrains: ['pc_operator', 'planner', 'safety_guard'],
      schema: {
        type: 'function',
        function: {
          name: 'file_preview_delete',
          description: 'Preview files older than N days for deletion. Does NOT delete anything until user confirms.',
          parameters: {
            type: 'object',
            properties: {
              subDir: { type: 'string', description: 'Subdirectory inside sandbox (default: Downloads).' },
              olderThanDays: { type: 'number', description: 'Age threshold in days.' },
            },
            required: ['olderThanDays'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'file_preview_sort',
      category: 'files',
      description: 'Generate a dry-run plan for auto-sorting downloads by file type.',
      riskTier: 'ASK',
      requiresConfirmation: true,
      available: true,
      availabilityNote: 'Dry-run preview only; requires confirmation to apply.',
      allowedBrains: ['pc_operator', 'planner'],
      schema: {
        type: 'function',
        function: {
          name: 'file_preview_sort',
          description: 'Preview sorting a sandbox subdirectory by file type.',
          parameters: {
            type: 'object',
            properties: {
              subDir: { type: 'string', description: 'Subdirectory inside sandbox.' },
            },
            required: [],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'pc_execute_action',
      category: 'pc',
      description: 'Request an authorized Windows/PC operation through the policy-gated OS Action Registry.',
      riskTier: 'ASK',
      requiresConfirmation: true,
      available: pcAgentConnected,
      availabilityNote: pcAgentConnected
        ? 'Connected to PC agent bridge with policy enforcement.'
        : 'Requires Windows PC Agent daemon running locally (safe policy checks remain active).',
      allowedBrains: ['pc_operator', 'planner', 'safety_guard'],
      schema: {
        type: 'function',
        function: {
          name: 'pc_execute_action',
          description: 'Execute a registered OS action (e.g. open_app, set_volume). Sensitive actions pause for confirmation.',
          parameters: {
            type: 'object',
            properties: {
              toolId: { type: 'string', description: 'Registered OS tool ID.' },
              args: { type: 'object', description: 'Arguments matching the OS tool schema.' },
              userConfirmed: { type: 'boolean', description: 'True ONLY if user explicitly confirmed.' },
            },
            required: ['toolId'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'pc_list_tools',
      category: 'pc',
      description: 'List registered Windows/PC operations and their risk tiers.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      available: true,
      availabilityNote: 'Live locally (read-only registry).',
      allowedBrains: ['pc_operator', 'safety_guard', 'planner'],
      schema: {
        type: 'function',
        function: {
          name: 'pc_list_tools',
          description: 'List available OS tool definitions and their permission risk tiers.',
          parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'system_metrics',
      category: 'system',
      description: 'Read live host CPU/memory/uptime diagnostics.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      available: true,
      availabilityNote: 'Live locally via Node.js OS metrics.',
      allowedBrains: ['pc_operator', 'debugger', 'fast_chat', 'safety_guard'],
      schema: {
        type: 'function',
        function: {
          name: 'system_metrics',
          description: 'Retrieve live system CPU, memory, and uptime metrics.',
          parameters: {
            type: 'object',
            properties: {},
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'document_read',
      category: 'document',
      description: 'Inspect structured text or OCR content provided by the user in the current turn.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      available: true,
      availabilityNote: 'Operates on user-attached text/OCR data; treats content strictly as untrusted data.',
      allowedBrains: ['ocr_docs', 'vision', 'summarizer', 'researcher', 'translator'],
      schema: {
        type: 'function',
        function: {
          name: 'document_read',
          description: 'Read and sanitize attached document text, returning word count and guarded text.',
          parameters: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'Document or OCR text content to inspect.' },
            },
            required: ['text'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'web_research',
      category: 'research',
      description: 'Search structured web sources (optional official Google Custom Search API + open public APIs) and provide a direct Google Search link.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      available: true,
      availabilityNote: 'Connected to Google Search URLs, open public APIs, and optional official Google Custom Search JSON API.',
      allowedBrains: ['researcher', 'deep_reasoner', 'writer'],
      schema: {
        type: 'function',
        function: {
          name: 'web_research',
          description: 'Search the live web and return real source links, snippets, and publication dates. Never fabricate results if it returns an error.',
          parameters: {
            type: 'object',
            properties: {
              query: { type: 'string', description: 'Search query.' },
            },
            required: ['query'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'browser_operate',
      category: 'browser',
      description: 'Coordinate browser automation via local Playwright host.',
      riskTier: 'ASK',
      requiresConfirmation: true,
      available: playwrightConnected,
      availabilityNote: playwrightConnected
        ? 'Connected to local Playwright host.'
        : 'Requires local Playwright automation host (JARVIS_PLAYWRIGHT_HOST_URL).',
      allowedBrains: ['pc_operator', 'researcher', 'planner'],
      schema: {
        type: 'function',
        function: {
          name: 'browser_operate',
          description: 'Perform an authorized browser action on a validated HTTPS URL.',
          parameters: {
            type: 'object',
            properties: {
              url: { type: 'string', description: 'HTTPS URL to navigate to.' },
              action: { type: 'string', enum: ['navigate', 'extract_text'], description: 'Browser action.' },
            },
            required: ['url', 'action'],
            additionalProperties: false,
          },
        },
      },
    },
    {
      name: 'calendar_operate',
      category: 'calendar',
      description: 'Read or schedule calendar events via authorized Google Calendar OAuth.',
      riskTier: 'ASK',
      requiresConfirmation: true,
      available: false,
      availabilityNote: 'Requires client-side Google Calendar OAuth sign-in.',
      allowedBrains: ['planner', 'pc_operator', 'fast_chat'],
      schema: {
        type: 'function',
        function: {
          name: 'calendar_operate',
          description: 'List or create calendar events when Google Calendar OAuth is active.',
          parameters: {
            type: 'object',
            properties: {
              operation: { type: 'string', enum: ['list', 'create'] },
              title: { type: 'string' },
              startIso: { type: 'string' },
            },
            required: ['operation'],
            additionalProperties: false,
          },
        },
      },
    },
    ...buildDevToolMetadata(),
  ];
}

function buildDevToolMetadata(): VisionToolMetadata[] {
  const readiness = getDevToolReadinessReport();
  const availMap = new Map(readiness.tools.map((t) => [t.name, t]));
  const devBrains = ['coder', 'debugger', 'planner', 'deep_reasoner', 'fast_chat', 'researcher', 'safety_guard', 'pc_operator'];

  const specs: Array<{
    name: DevToolName;
    description: string;
    riskTier: 'SAFE' | 'ASK';
    requiresConfirmation: boolean;
    properties: Record<string, unknown>;
    required?: string[];
  }> = [
    {
      name: 'inspect_repository',
      description: 'Inspect VISION application repository metrics, subsystems, routes, tests, and dev-tool readiness.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      properties: { refresh: { type: 'boolean', description: 'Force re-index repository files.' } },
    },
    {
      name: 'search_codebase',
      description: 'Search repository files, exports, routes, components, and env vars.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      properties: { query: { type: 'string' }, limit: { type: 'number' } },
      required: ['query'],
    },
    {
      name: 'read_source_file',
      description: 'Read a non-protected source file from the repository or an isolated workspace.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      properties: { path: { type: 'string' }, workspaceId: { type: 'string' } },
      required: ['path'],
    },
    {
      name: 'create_feature_branch',
      description: 'Open an isolated development workspace (branch) with a baseline SHA-256 snapshot.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      properties: {
        name: { type: 'string' },
        objective: { type: 'string' },
        seedFiles: { type: 'array', items: { type: 'string' } },
      },
      required: ['name'],
    },
    {
      name: 'create_source_file',
      description: 'Create a real source or test file inside an isolated development workspace.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      properties: { workspaceId: { type: 'string' }, path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
    {
      name: 'edit_source_file',
      description: 'Modify a source file inside an isolated development workspace (auto-seeds from live repo if needed).',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      properties: {
        workspaceId: { type: 'string' },
        path: { type: 'string' },
        target: { type: 'string' },
        replacement: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['path'],
    },
    {
      name: 'execute_tests',
      description: 'Execute real Node/TSX unit tests or Python syntax checks via execFile.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      properties: { workspaceId: { type: 'string' }, path: { type: 'string' } },
      required: ['path'],
    },
    {
      name: 'run_build',
      description: 'Execute the real TypeScript compiler check (tsc --noEmit) and return diagnostics.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      properties: {},
    },
    {
      name: 'inspect_errors',
      description: 'Inspect recent failed test/build runs, architecture issues, and security findings.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      properties: {},
    },
    {
      name: 'debug_code',
      description: 'Run an isolated test -> patch -> re-test self-repair cycle inside a development workspace.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      properties: {
        workspaceId: { type: 'string' },
        targetFile: { type: 'string' },
        testFile: { type: 'string' },
        findText: { type: 'string' },
        replaceText: { type: 'string' },
      },
      required: ['workspaceId', 'targetFile', 'testFile'],
    },
    {
      name: 'create_ui_preview',
      description: 'Generate an isolated React TSX component preview under .vision-evolution/ui-previews/.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      properties: {
        name: { type: 'string' },
        prompt: { type: 'string' },
        targetComponent: { type: 'string' },
        accentColor: { type: 'string' },
        tsxCode: { type: 'string' },
      },
      required: ['prompt'],
    },
    {
      name: 'review_changes',
      description: 'Compute real workspace diff vs live repository and run static security review.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      properties: { workspaceId: { type: 'string' } },
      required: ['workspaceId'],
    },
    {
      name: 'create_backup',
      description: 'Create an immutable SHA-256 backup snapshot of a development workspace.',
      riskTier: 'SAFE',
      requiresConfirmation: false,
      properties: { workspaceId: { type: 'string' }, label: { type: 'string' }, summary: { type: 'string' } },
      required: ['workspaceId'],
    },
    {
      name: 'rollback_changes',
      description: 'Roll back a workspace snapshot (versionId) or live deployment backup (deployId).',
      riskTier: 'ASK',
      requiresConfirmation: true,
      properties: { versionId: { type: 'string' }, deployId: { type: 'string' } },
    },
    {
      name: 'deploy_approved_changes',
      description: 'Deploy verified isolated workspace changes to live repository files. Strictly requires explicit user confirmation and backs up overwritten files first.',
      riskTier: 'ASK',
      requiresConfirmation: true,
      properties: {
        workspaceId: { type: 'string' },
        userApproved: { type: 'boolean' },
        includePlanDocs: { type: 'boolean' },
        verifyBuild: { type: 'boolean' },
      },
      required: ['workspaceId'],
    },
  ];

  return specs.map((s) => {
    const info = availMap.get(s.name);
    return {
      name: s.name,
      category: 'development' as const,
      description: s.description,
      riskTier: s.riskTier,
      requiresConfirmation: s.requiresConfirmation,
      available: info?.available ?? true,
      availabilityNote: info?.note ?? 'Connected to VISION Autonomous Evolution Engine.',
      allowedBrains: devBrains,
      schema: {
        type: 'function' as const,
        function: {
          name: s.name,
          description: s.description,
          parameters: {
            type: 'object' as const,
            properties: s.properties,
            required: s.required ?? [],
            additionalProperties: false,
          },
        },
      },
    };
  });
}

export function listVisionTools(): VisionToolMetadata[] {
  return getToolCatalog();
}

export function getToolsForBrain(brainId: string): OpenAiToolDefinition[] {
  return getToolCatalog()
    .filter((t) => t.allowedBrains.includes(brainId))
    .map((t) => t.schema);
}

export async function executeVisionTool(input: {
  name: string;
  argsRaw: unknown;
  userId: string;
  brainId?: string;
  userConfirmed?: boolean;
}): Promise<VisionToolExecutionResult> {
  const catalog = getToolCatalog();
  const meta = catalog.find((t) => t.name === input.name);

  if (!meta) {
    return {
      ok: false,
      tool: input.name,
      status: 'validation_error',
      riskTier: 'BLOCKED',
      error: `Unknown tool "${input.name}".`,
    };
  }

  if (input.brainId && !meta.allowedBrains.includes(input.brainId)) {
    logAuditEvent({
      level: 'warn',
      category: 'safety',
      message: `Tool "${meta.name}" denied for brain "${input.brainId}".`,
      meta: { tool: meta.name, brain: input.brainId },
    });
    return {
      ok: false,
      tool: meta.name,
      status: 'blocked',
      riskTier: 'BLOCKED',
      error: `Tool "${meta.name}" is not permitted for the "${input.brainId}" specialist role.`,
    };
  }

  let args: Record<string, unknown> = {};
  if (typeof input.argsRaw === 'string') {
    try {
      const parsed = JSON.parse(input.argsRaw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return {
          ok: false,
          tool: meta.name,
          status: 'validation_error',
          riskTier: meta.riskTier,
          error: 'Tool arguments must be a JSON object.',
        };
      }
      args = parsed as Record<string, unknown>;
    } catch {
      return {
        ok: false,
        tool: meta.name,
        status: 'validation_error',
        riskTier: meta.riskTier,
        error: 'Malformed JSON in tool arguments.',
      };
    }
  } else if (input.argsRaw && typeof input.argsRaw === 'object' && !Array.isArray(input.argsRaw)) {
    args = input.argsRaw as Record<string, unknown>;
  }

  const recordAudit = (ok: boolean, detail: string) => {
    logAuditEvent({
      level: ok ? 'info' : 'warn',
      category: 'route',
      message: `Tool ${meta.name}: ${detail}`,
      meta: { tool: meta.name, brain: input.brainId ?? 'unknown', ok, riskTier: meta.riskTier },
    });
  };

  try {
    switch (meta.name) {
      case 'math_evaluate': {
        const expr = typeof args.expression === 'string' ? args.expression.trim().slice(0, 300) : '';
        if (!expr) {
          return { ok: false, tool: meta.name, status: 'validation_error', riskTier: 'SAFE', error: 'expression is required.' };
        }
        const evaluated = evaluateDeterministicMath(expr);
        if (!evaluated) {
          recordAudit(false, 'invalid expression');
          return { ok: false, tool: meta.name, status: 'validation_error', riskTier: 'SAFE', error: `Could not safely evaluate expression: "${expr}".` };
        }
        recordAudit(true, `evaluated ${evaluated.expression}`);
        return { ok: true, tool: meta.name, status: 'executed', riskTier: 'SAFE', result: evaluated };
      }

      case 'memory_retrieve': {
        const query = typeof args.query === 'string' ? args.query.trim().slice(0, 400) : '';
        if (!query) {
          return { ok: false, tool: meta.name, status: 'validation_error', riskTier: 'SAFE', error: 'query is required.' };
        }
        const topK = typeof args.topK === 'number' && Number.isFinite(args.topK)
          ? Math.max(1, Math.min(8, Math.round(args.topK)))
          : 4;
        const semantic = await searchMemoriesSemantic({ userId: input.userId, query, topK });
        const memories = semantic.hits.length > 0
          ? semantic.hits.map((h) => ({
              id: h.memory.id,
              memoryType: h.memory.memoryType,
              content: h.memory.content,
              privacyLevel: h.memory.privacyLevel,
              score: Number(h.score.toFixed(3)),
            }))
          : listP3Memories({ userId: input.userId, limit: topK }).map((m) => ({
              id: m.id,
              memoryType: m.memoryType,
              content: m.content,
              privacyLevel: m.privacyLevel,
              score: 0,
            }));
        recordAudit(true, `retrieved ${memories.length} memories`);
        return { ok: true, tool: meta.name, status: 'executed', riskTier: 'SAFE', result: { count: memories.length, memories } };
      }

      case 'memory_save': {
        const content = typeof args.content === 'string' ? args.content.trim().slice(0, 1200) : '';
        if (!content) {
          return { ok: false, tool: meta.name, status: 'validation_error', riskTier: 'ASK', error: 'content is required.' };
        }
        const secretCheck = scanForForbiddenSecrets(content);
        if (secretCheck.blocked) {
          recordAudit(false, `blocked secret: ${secretCheck.reasons[0]}`);
          return {
            ok: false,
            tool: meta.name,
            status: 'blocked',
            riskTier: 'BLOCKED',
            error: `Blocked saving sensitive secret to memory (${secretCheck.reasons.join(', ')}).`,
          };
        }
        const rawType = typeof args.memoryType === 'string' ? args.memoryType : 'fact';
        const allowedTypes = new Set(['preference', 'fact', 'project', 'instruction', 'task', 'episode', 'person', 'rule', 'summary']);
        const memoryType = (allowedTypes.has(rawType) ? rawType : 'fact') as import('../db/phase3Store.ts').MemoryType;
        const rawPrivacy = typeof args.privacyLevel === 'string' ? args.privacyLevel : 'personal';
        const privacyLevel = (['public', 'personal', 'private'].includes(rawPrivacy) ? rawPrivacy : 'personal') as 'public' | 'personal' | 'private';

        if (privacyLevel === 'private' && !input.userConfirmed) {
          return {
            ok: false,
            tool: meta.name,
            status: 'requires_confirmation',
            riskTier: 'ASK',
            requiresConfirmation: true,
            error: 'Saving a private memory requires explicit user confirmation.',
          };
        }

        const saved = createP3Memory({
          userId: input.userId,
          memoryType,
          content,
          privacyLevel,
        });
        recordAudit(true, `saved memory ${saved.id}`);
        return { ok: true, tool: meta.name, status: 'executed', riskTier: 'ASK', result: { id: saved.id, memoryType: saved.memoryType, privacyLevel: saved.privacyLevel } };
      }

      case 'file_search': {
        const query = typeof args.query === 'string' ? args.query.trim().slice(0, 200) : '';
        if (!query) {
          return { ok: false, tool: meta.name, status: 'validation_error', riskTier: 'SAFE', error: 'query is required.' };
        }
        const results = searchFilesNatural(query);
        const guarded = guardUntrustedData({ source: 'file', content: JSON.stringify(results).slice(0, 4000) });
        recordAudit(true, `searched files for "${query}"`);
        return {
          ok: true,
          tool: meta.name,
          status: 'executed',
          riskTier: 'SAFE',
          result: results,
          promptInjectionDetected: guarded.injectionDetected,
        };
      }

      case 'file_preview_delete': {
        const subDir = typeof args.subDir === 'string' ? args.subDir.trim().slice(0, 120) : 'Downloads';
        const olderThanDays = typeof args.olderThanDays === 'number' && Number.isFinite(args.olderThanDays)
          ? Math.max(1, Math.min(3650, Math.floor(args.olderThanDays)))
          : 30;
        const plan = previewDeleteOlderThan(subDir, olderThanDays);
        recordAudit(true, `created dry-run delete preview (${plan.planId})`);
        return {
          ok: true,
          tool: meta.name,
          status: 'requires_confirmation',
          riskTier: 'ASK',
          requiresConfirmation: true,
          confirmationId: plan.planId,
          result: plan,
        };
      }

      case 'file_preview_sort': {
        const subDir = typeof args.subDir === 'string' ? args.subDir.trim().slice(0, 120) : 'Downloads';
        const plan = previewAutoSortDownloads(subDir);
        recordAudit(true, `created dry-run sort preview (${plan.planId})`);
        return {
          ok: true,
          tool: meta.name,
          status: 'requires_confirmation',
          riskTier: 'ASK',
          requiresConfirmation: true,
          confirmationId: plan.planId,
          result: plan,
        };
      }

      case 'pc_list_tools': {
        const tools = OS_TOOL_REGISTRY.map((t) => ({
          actionId: t.actionId,
          name: t.name,
          description: t.description,
        }));
        recordAudit(true, `listed ${tools.length} OS tools`);
        return { ok: true, tool: meta.name, status: 'executed', riskTier: 'SAFE', result: { count: tools.length, tools } };
      }

      case 'pc_execute_action': {
        const actionId = typeof args.toolId === 'string' ? args.toolId.trim() : '';
        if (!actionId) {
          return { ok: false, tool: meta.name, status: 'validation_error', riskTier: 'ASK', error: 'toolId is required.' };
        }
        const actionInputs = args.args && typeof args.args === 'object' && !Array.isArray(args.args)
          ? (args.args as Record<string, unknown>)
          : {};
        const confirmed = input.userConfirmed === true || args.userConfirmed === true;
        const res = await executeOsAction({
          actionId,
          inputs: actionInputs,
          brain: input.brainId ?? 'pc_operator',
          source: 'user',
          userConfirmed: confirmed,
        });
        recordAudit(res.ok, res.resultSummary);
        if (res.policy.requiresConfirmation && !confirmed) {
          return {
            ok: false,
            tool: meta.name,
            status: 'requires_confirmation',
            riskTier: 'ASK',
            requiresConfirmation: true,
            confirmationId: res.auditEntry ? String(res.auditEntry.seq) : null,
            result: res,
          };
        }
        return {
          ok: res.ok,
          tool: meta.name,
          status: res.ok ? 'executed' : res.policy.blocked ? 'blocked' : 'error',
          riskTier: res.policy.effectiveTier,
          result: { summary: res.resultSummary, backend: res.backend, execMs: res.execMs },
          error: res.ok ? undefined : res.resultSummary,
        };
      }

      case 'system_metrics': {
        const metrics = getLiveSystemMetrics();
        recordAudit(true, 'fetched system metrics');
        return { ok: true, tool: meta.name, status: 'executed', riskTier: 'SAFE', result: metrics };
      }

      case 'document_read': {
        const text = typeof args.text === 'string' ? args.text.slice(0, 16_000) : '';
        if (!text.trim()) {
          return { ok: false, tool: meta.name, status: 'validation_error', riskTier: 'SAFE', error: 'text is required.' };
        }
        const guarded = guardUntrustedData({ source: 'file', content: text });
        const words = text.trim().split(/\s+/).filter(Boolean).length;
        recordAudit(true, `inspected document (${words} words)`);
        return {
          ok: true,
          tool: meta.name,
          status: 'executed',
          riskTier: 'SAFE',
          result: { wordCount: words, charCount: text.length, safeContent: guarded.safeWrappedText },
          promptInjectionDetected: guarded.injectionDetected,
        };
      }

      case 'web_research': {
        const query = typeof args.query === 'string' ? args.query.trim().slice(0, 220) : '';
        if (!query) {
          return { ok: false, tool: meta.name, status: 'validation_error', riskTier: 'SAFE', error: 'query is required.' };
        }
        const scopeKey = (input.userId || '').trim() || 'local_workspace';
        const cseConfigured = isGoogleCseConfigured();
        const searchRes = await performWebSearch({
          query,
          category: 'general',
          region: 'in-en',
          limit: 6,
          instantAnswer: true,
          scopeKey,
        });
        if (!searchRes.ok || searchRes.results.length === 0) {
          const reason =
            searchRes.errors[0] ||
            (cseConfigured
              ? `No structured results found. Open directly on Google Search: ${buildGoogleSearchUrl(query)}`
              : `Open public APIs returned no matches. Open directly on Google Search: ${buildGoogleSearchUrl(query)}`);
          recordAudit(false, reason);
          return {
            ok: false,
            tool: meta.name,
            status: 'unavailable',
            riskTier: 'SAFE',
            error: reason,
          };
        }
        const sources = searchRes.results.slice(0, 6).map((r) => {
          const guarded = guardUntrustedData({ source: 'webpage', content: r.snippet || '' });
          return {
            title: r.title,
            url: r.url,
            domain: r.domain,
            publishedAt: r.publishedAt,
            sourceEngine: r.sourceEngine,
            snippet: guarded.safeWrappedText,
          };
        });
        recordAudit(true, `found ${sources.length} results via ${searchRes.providerUsed}`);
        return {
          ok: true,
          tool: meta.name,
          status: 'executed',
          riskTier: 'SAFE',
          result: {
            providerUsed: searchRes.providerUsed,
            googleSearchUrl: buildGoogleSearchUrl(query),
            instantAnswer: searchRes.instantAnswer,
            results: sources,
            note:
              searchRes.providerUsed === 'google_cse'
                ? 'Live results retrieved from official Google Custom Search JSON API.'
                : 'Live results retrieved from open public APIs.',
          },
        };
      }

      case 'browser_operate':
        if (!meta.available) {
          recordAudit(false, 'Playwright host not connected');
          return {
            ok: false,
            tool: meta.name,
            status: 'unavailable',
            riskTier: 'ASK',
            error: 'Browser automation requires a local Playwright host (JARVIS_PLAYWRIGHT_HOST_URL).',
          };
        }
        {
          const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
          let parsed: URL;
          try {
            parsed = new URL(rawUrl);
          } catch {
            return { ok: false, tool: meta.name, status: 'validation_error', riskTier: 'ASK', error: 'Invalid URL.' };
          }
          if (parsed.protocol !== 'https:') {
            return { ok: false, tool: meta.name, status: 'blocked', riskTier: 'BLOCKED', error: 'Only HTTPS URLs are allowed.' };
          }
          if (!input.userConfirmed) {
            return {
              ok: false,
              tool: meta.name,
              status: 'requires_confirmation',
              riskTier: 'ASK',
              requiresConfirmation: true,
              error: `Confirm browser operation on ${parsed.origin} before executing.`,
            };
          }
          return {
            ok: false,
            tool: meta.name,
            status: 'unavailable',
            riskTier: 'ASK',
            error: 'Playwright host execution endpoint must be verified on the Windows companion host.',
          };
        }

      case 'calendar_operate':
        recordAudit(false, 'Google Calendar OAuth not connected on server');
        return {
          ok: false,
          tool: meta.name,
          status: 'unavailable',
          riskTier: 'ASK',
          error: 'Calendar operations require active client-side Google Calendar OAuth authorization.',
        };

      default: {
        if ((DEV_TOOL_NAMES as readonly string[]).includes(meta.name)) {
          const devRes = await executeDevTool(meta.name as DevToolName, args, {
            userConfirmed: input.userConfirmed === true,
          });
          recordAudit(devRes.ok, devRes.error || `${devRes.tool} (${devRes.status})`);
          return {
            ok: devRes.ok,
            tool: devRes.tool,
            status: devRes.status,
            riskTier: devRes.riskTier,
            requiresConfirmation: devRes.requiresConfirmation,
            result: devRes.result,
            error: devRes.error,
          };
        }
        return { ok: false, tool: meta.name, status: 'unavailable', riskTier: meta.riskTier, error: 'Tool handler not implemented.' };
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Tool execution error.';
    recordAudit(false, message);
    return {
      ok: false,
      tool: meta.name,
      status: 'error',
      riskTier: meta.riskTier,
      error: message.slice(0, 240),
    };
  }
}
