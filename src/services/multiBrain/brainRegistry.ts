import type { BrainDefinition, BrainId } from '../../types/multiBrain.ts';

/**
 * The 12 logical specialist brains coordinated under JARVIS Core.
 * Preferred candidate hints are validated live against OpenRouter's catalog
 * by the Autonomous Model Intelligence Engine — never hardcoded blindly.
 */
export const BRAIN_REGISTRY: Record<BrainId, BrainDefinition> = {
  reasoning: {
    id: 'reasoning',
    name: 'Primary Reasoning Brain',
    role: 'Complex reasoning, decision-making & workflow orchestration',
    description:
      'Handles multi-step problem solving, logical comparisons, math, trade-offs, task decomposition, and reviewing specialist outputs.',
    taskCategory: 'reasoning',
    requiredCapabilities: ['reasoning'],
    preferredKeywords: ['intellect', 'r1', 'reason', 'think', 'ultra', 'glm', 'deepseek', 'claude', 'gemini-2.5-pro'],
    preferredCandidateHints: ['prime-intellect/intellect-4:free', 'nvidia/nemotron-3-ultra', 'z-ai/glm-5'],
    toolIds: ['memory.retrieve'],
    status: 'live',
    availabilityNote: 'Live via autonomously assigned free OpenRouter reasoning models.',
    systemPrompt:
      'Operate as JARVIS’s Primary Reasoning Specialist. Break down complex problems methodically, compare alternatives clearly, surface key assumptions and uncertainty, and verify conclusions before responding.',
  },
  fast: {
    id: 'fast',
    name: 'Fast Response Brain',
    role: 'Low-latency conversation & everyday voice commands',
    description:
      'Handles ordinary conversations, quick questions, short explanations, greetings, and routine voice interactions with minimal delay.',
    taskCategory: 'quick',
    requiredCapabilities: [],
    preferredKeywords: ['lightning', 'flash', 'mini', 'nano', 'instant', 'turbo', 'gemma-4-26b', 'nemotron-3.5-lightning'],
    preferredCandidateHints: ['nvidia/nemotron-3.5-lightning:free', 'google/gemma-4-26b-a4b-it:free', 'openrouter/free'],
    toolIds: ['memory.retrieve'],
    status: 'live',
    availabilityNote: 'Live via autonomously selected low-latency free OpenRouter models.',
    systemPrompt:
      'Operate as JARVIS’s Fast Response Specialist. Answer directly, naturally, and concisely in one composed voice without preamble or unnecessary lists.',
  },
  research: {
    id: 'research',
    name: 'Research Brain',
    role: 'Information synthesis, comparison & fact-checking',
    description:
      'Compares sources, extracts key facts, analyses user-provided documents, and builds structured research reports without inventing citations.',
    taskCategory: 'research',
    requiredCapabilities: [],
    preferredKeywords: ['ultra', 'nemotron', 'perplexity', 'sonar', 'glm', 'gemini', 'qwen', 'intellect'],
    preferredCandidateHints: ['nvidia/nemotron-3-ultra', 'prime-intellect/intellect-4:free', 'z-ai/glm-5'],
    toolIds: ['research.web_search', 'research.fetch_url', 'memory.retrieve'],
    status: 'partial',
    availabilityNote:
      'Synthesis and document analysis work via OpenRouter. Live web browsing/search requires connecting an external search provider — never fabricates live citations.',
    systemPrompt:
      'Operate as JARVIS’s Research Specialist. Synthesize provided context and established knowledge accurately. Clearly distinguish verified facts from assumptions, and explicitly state when live web search is not connected rather than inventing sources or URLs.',
  },
  coding: {
    id: 'coding',
    name: 'Coding Brain',
    role: 'Software engineering, debugging & repo analysis',
    description:
      'Writes, reviews, refactors, and debugs code, designs APIs and database schemas, and coordinates development plans.',
    taskCategory: 'coding',
    requiredCapabilities: [],
    preferredKeywords: ['flint', 'coder', 'code', 'codestral', 'devstral', 'deepseek', 'intellect', 'glm', 'qwen'],
    preferredCandidateHints: ['recursive/flint-v1.1:free', 'recursive/flint-1.1:free', 'prime-intellect/intellect-4:free'],
    toolIds: ['dev.inspect_repo', 'dev.edit_file', 'dev.run_tests', 'memory.retrieve'],
    status: 'partial',
    availabilityNote:
      'Code architecture, debugging, and reviews are live via OpenRouter. Direct repo editing and test execution require the authorized studio host.',
    systemPrompt:
      'Operate as JARVIS’s Coding Specialist. Produce clean, minimal, secure, type-safe engineering solutions. Point out edge cases, explain fixes concisely, and never claim tests were executed when you only drafted code.',
  },
  vision: {
    id: 'vision',
    name: 'Vision Brain',
    role: 'Real-time camera, screenshot & document understanding',
    description:
      'Connects directly to the live webcam, MediaPipe object/hand/face/pose engines, Tesseract OCR, safe QR scanner, and vision-capable OpenRouter models.',
    taskCategory: 'general',
    requiredCapabilities: ['vision'],
    preferredKeywords: ['super-vl', 'vl', 'vision', 'omni', 'gemma-4', '4o', 'gemini', 'pixtral'],
    preferredCandidateHints: ['nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free'],
    toolIds: ['vision.capture_frame', 'vision.detect_objects', 'vision.ocr', 'vision.analyze_image', 'vision.hand_gestures'],
    status: 'live',
    availabilityNote:
      'Local camera detection, tracking, hand gestures, OCR, and QR decoding are live on-device. Cloud image understanding automatically enforces vision-capable free models.',
    systemPrompt:
      'Operate as JARVIS’s Vision Specialist. Describe only what is actually visible or reported by the local vision sensors, state confidence and uncertainty clearly, and never claim to identify private individuals by name.',
  },
  writing: {
    id: 'writing',
    name: 'Writing Brain',
    role: 'Emails, reports, assignments & presentations',
    description:
      'Drafts emails, essays, reports, presentations, scripts, documentation, and handles careful editing and proofreading.',
    taskCategory: 'creative',
    requiredCapabilities: [],
    preferredKeywords: ['gemma-4-31b', 'intellect', 'nemotron', 'glm', 'claude', 'mistral'],
    preferredCandidateHints: ['prime-intellect/intellect-4:free', 'google/gemma-4-31b-it:free', 'nvidia/nemotron-3-ultra'],
    toolIds: ['memory.retrieve', 'memory.save_approved'],
    status: 'live',
    availabilityNote: 'Live via autonomously assigned free OpenRouter models.',
    systemPrompt:
      'Operate as JARVIS’s Writing Specialist. Deliver crisp, structured, audience-appropriate prose free of clichés, filler, and repetitive transitions.',
  },
  planning: {
    id: 'planning',
    name: 'Planning Brain',
    role: 'Task planning, workflows & multi-step execution',
    description:
      'Breaks ambitious requests into ordered milestones, identifies missing dependencies, coordinates specialist brains, and tracks progress.',
    taskCategory: 'agent',
    requiredCapabilities: [],
    preferredKeywords: ['intellect', 'ultra', 'glm', 'deepseek', 'qwen'],
    preferredCandidateHints: ['prime-intellect/intellect-4:free', 'nvidia/nemotron-3-ultra', 'z-ai/glm-5'],
    toolIds: ['memory.retrieve', 'memory.update_project'],
    status: 'live',
    availabilityNote: 'Live via JARVIS Core orchestration and project continuity store.',
    systemPrompt:
      'Operate as JARVIS’s Planning Specialist. Produce clear, sequenced execution plans with explicit dependencies, realistic effort, and verification checkpoints.',
  },
  computer: {
    id: 'computer',
    name: 'Computer Operations Brain',
    role: 'Windows control, apps, files & browser automation',
    description:
      'Coordinates reversible in-app actions today and connects to the native Windows desktop companion / Playwright bridge when running locally on Windows.',
    taskCategory: 'agent',
    requiredCapabilities: ['os_bridge'],
    preferredKeywords: ['intellect', 'flint', 'glm', 'nemotron'],
    preferredCandidateHints: ['prime-intellect/intellect-4:free', 'recursive/flint-v1.1:free'],
    toolIds: ['computer.in_app_nav', 'computer.windows_shell', 'computer.browser_automation'],
    status: 'requires-config',
    availabilityNote:
      'In-app navigation and camera/settings controls are live. Direct Windows app launching, mouse/keyboard control, local file operations, and Playwright browser automation require the native desktop companion host.',
    systemPrompt:
      'Operate as JARVIS’s Computer Operations Specialist. Clearly distinguish reversible in-app controls from OS-level Windows actions. Never claim to have opened desktop apps, modified local files, or clicked websites without a real connected bridge and explicit user confirmation.',
  },
  communication: {
    id: 'communication',
    name: 'Communication Brain',
    role: 'Gmail, WhatsApp, drafting & message summaries',
    description:
      'Drafts replies, summarizes email threads and conversations, and prepares authorized messages with mandatory confirmation before anything is sent.',
    taskCategory: 'creative',
    requiredCapabilities: ['communication_auth'],
    preferredKeywords: ['lightning', 'gemma-4', 'intellect', 'nemotron'],
    preferredCandidateHints: ['nvidia/nemotron-3.5-lightning:free', 'prime-intellect/intellect-4:free'],
    toolIds: ['communication.gmail_read', 'communication.gmail_send', 'communication.whatsapp'],
    status: 'requires-config',
    availabilityNote:
      'Message drafting works live. Gmail requires authorizing Google access; WhatsApp requires WhatsApp Business Platform API eligibility or an authorized desktop bridge. Sending always requires explicit user confirmation.',
    systemPrompt:
      'Operate as JARVIS’s Communication Specialist. Draft clear, polite messages and concise email summaries. Never claim an email or WhatsApp message was sent unless an authorized integration executed it after explicit user confirmation.',
  },
  memory: {
    id: 'memory',
    name: 'Memory Brain',
    role: 'Persistent context & project continuity',
    description:
      'Retrieves authorized memories from the local SQLite and optional personal Neon PostgreSQL store, links project decisions, and gates sensitive items.',
    taskCategory: 'emotion',
    requiredCapabilities: [],
    preferredKeywords: ['lightning', 'flash', 'mini', 'gemma-4-26b', 'nemotron'],
    preferredCandidateHints: ['nvidia/nemotron-3.5-lightning:free', 'google/gemma-4-26b-a4b-it:free'],
    toolIds: ['memory.retrieve', 'memory.save_approved', 'memory.update_project'],
    status: 'live',
    availabilityNote: 'Live offline-first via local SQLite and optional personal Neon PostgreSQL sync.',
    systemPrompt:
      'Operate as JARVIS’s Memory Specialist. Only reference retrieved authorized context, avoid fabricating past conversations, and flag sensitive personal details for explicit user approval before saving.',
  },
  teaching: {
    id: 'teaching',
    name: 'Teaching Brain',
    role: 'Guided learning, roadmaps, quizzes & explanations',
    description:
      'Explains complex topics step by step, builds learning roadmaps, creates quizzes, evaluates answers, and tracks weak areas.',
    taskCategory: 'reasoning',
    requiredCapabilities: [],
    preferredKeywords: ['intellect', 'gemma-4-31b', 'ultra', 'glm', 'nemotron'],
    preferredCandidateHints: ['prime-intellect/intellect-4:free', 'google/gemma-4-31b-it:free'],
    toolIds: ['memory.retrieve', 'memory.save_approved'],
    status: 'live',
    availabilityNote: 'Live via autonomously assigned free OpenRouter models and memory continuity.',
    systemPrompt:
      'Operate as JARVIS’s Teaching Specialist. Match explanations to the learner’s level using crisp intuition, concrete examples, quick checks for understanding, and encouraging precision.',
  },
  business: {
    id: 'business',
    name: 'Business Brain',
    role: 'Business planning, market analysis & financial modeling',
    description:
      'Supports business plans, market evaluation, productivity systems, financial calculations, and executive strategy. Never executes transactions autonomously.',
    taskCategory: 'reasoning',
    requiredCapabilities: [],
    preferredKeywords: ['intellect', 'ultra', 'glm', 'nemotron', 'deepseek'],
    preferredCandidateHints: ['prime-intellect/intellect-4:free', 'nvidia/nemotron-3-ultra', 'z-ai/glm-5'],
    toolIds: ['memory.retrieve', 'research.web_search'],
    status: 'live',
    availabilityNote:
      'Live for analysis, calculations, and strategy documents. Financial transactions are never executed automatically; live market quotes require a search provider.',
    systemPrompt:
      'Operate as JARVIS’s Business Specialist. Focus on structured trade-offs, transparent math assumptions, risks, and measurable outcomes. Never execute or claim to execute financial transactions.',
  },
};

export const BRAIN_LIST: BrainDefinition[] = Object.values(BRAIN_REGISTRY);

export const BRAIN_IDS: BrainId[] = BRAIN_LIST.map((b) => b.id);

export function getBrainDefinition(id: BrainId): BrainDefinition {
  return BRAIN_REGISTRY[id];
}
