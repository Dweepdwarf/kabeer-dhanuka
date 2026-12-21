import type { ComponentType } from 'react';
import {
  Activity,
  Brain,
  Camera,
  Database,
  GraduationCap,
  HardDrive,
  Info,
  LayoutGrid,
  Orbit,
  Palette,
  PlugZap,
  ShieldCheck,
  Terminal,
  Volume2,
  Workflow,
} from 'lucide-react';
import type { SettingsTab } from '../SettingsPanel';

export type SettingsSectionId =
  | 'command-centre'
  | 'intelligence'
  | 'voice'
  | 'vision'
  | 'spatial'
  | 'memory'
  | 'education'
  | 'integrations'
  | 'workflows'
  | 'pc'
  | 'database-sync'
  | 'security'
  | 'appearance'
  | 'diagnostics'
  | 'about';

export interface SettingsSectionMeta {
  id: SettingsSectionId;
  label: string;
  shortLabel: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
  group: 'core' | 'capabilities' | 'system';
}

export const SETTINGS_SECTIONS: SettingsSectionMeta[] = [
  {
    id: 'command-centre',
    label: 'Command Centre',
    shortLabel: 'Overview',
    description: 'Operational status, integrations, resources, and quick diagnostics',
    icon: LayoutGrid,
    group: 'core',
  },
  {
    id: 'intelligence',
    label: 'Intelligence',
    shortLabel: 'Intelligence',
    description: 'NVIDIA Direct primary model, OpenRouter full catalog, and 22 specialist brain roles',
    icon: Brain,
    group: 'core',
  },
  {
    id: 'voice',
    label: 'Voice & Personality',
    shortLabel: 'Voice',
    description: 'ElevenLabs library, preview studio, language, mic, and tone',
    icon: Volume2,
    group: 'core',
  },
  {
    id: 'vision',
    label: 'Vision & Camera',
    shortLabel: 'Vision',
    description: 'Camera pipeline, tracking, custom gestures, and emergency kill switch',
    icon: Camera,
    group: 'capabilities',
  },
  {
    id: 'spatial',
    label: 'Spatial Interface',
    shortLabel: 'Spatial / AR',
    description: 'Crimson hologram mode, 3D models, GLB/GLTF import, hand calibration, and WebXR AR',
    icon: Orbit,
    group: 'capabilities',
  },
  {
    id: 'memory',
    label: 'Memory & Personalization',
    shortLabel: 'Memory',
    description: 'Long-term recall, private mode, sync, retention, and export',
    icon: Database,
    group: 'capabilities',
  },
  {
    id: 'education',
    label: 'Education Mode',
    shortLabel: 'Education',
    description: 'Auto-teaching, auto-switch, teaching style, sources, citations, assessments, and spaced repetition',
    icon: GraduationCap,
    group: 'capabilities',
  },
  {
    id: 'integrations',
    label: 'Integrations & Connected Apps',
    shortLabel: 'Integrations',
    description: 'Google Ecosystem, WhatsApp, Telegram, Discord, Spotify, GitHub, Notion, Browser & Desktop health',
    icon: PlugZap,
    group: 'capabilities',
  },
  {
    id: 'workflows',
    label: 'Cross-App Workflows',
    shortLabel: 'Workflows',
    description: 'Permission-gated email, Drive, Calendar, and Instagram workflows with dry-run & audit log',
    icon: Workflow,
    group: 'capabilities',
  },
  {
    id: 'pc',
    label: 'PC & Automation',
    shortLabel: 'PC Control',
    description: 'Operator permissions, file access, macros, audit chain, and kill switch',
    icon: Terminal,
    group: 'capabilities',
  },
  {
    id: 'database-sync',
    label: 'Database, Backup & Security Audit',
    shortLabel: 'Database & Backup',
    description: 'Local SQLite, optional Neon PostgreSQL sync, backup/restore, and non-secret config export',
    icon: HardDrive,
    group: 'system',
  },
  {
    id: 'security',
    label: 'VISION Key Vault & Providers',
    shortLabel: 'Key Vault',
    description: 'Central AES-256-GCM vault for AI, Voice, Google/Meta, Messaging, Spotify, Productivity & PC Agent keys',
    icon: ShieldCheck,
    group: 'system',
  },
  {
    id: 'appearance',
    label: 'Appearance & Experience',
    shortLabel: 'Appearance',
    description: 'Crimson theme, atomic particle sphere studio, motion, and sound',
    icon: Palette,
    group: 'system',
  },
  {
    id: 'diagnostics',
    label: 'Performance & Diagnostics',
    shortLabel: 'Diagnostics',
    description: 'CPU, RAM, WebGL renderer, latency profiler, logs, and cache',
    icon: Activity,
    group: 'system',
  },
  {
    id: 'about',
    label: 'About VISION',
    shortLabel: 'About',
    description: 'Version details, architecture credits, export, import, and reset',
    icon: Info,
    group: 'system',
  },
];

export interface SettingsSearchItem {
  id: string;
  label: string;
  description: string;
  section: SettingsSectionId;
  subTab?: string;
  keywords: string[];
}

export const SETTINGS_SEARCH_INDEX: SettingsSearchItem[] = [
  { id: 'cc-status', label: 'System Status Overview', description: 'Live AI, voice, camera, memory, and PC operator checks', section: 'command-centre', keywords: ['overview', 'status', 'health', 'dashboard', 'home'] },
  { id: 'cc-quick', label: 'Quick Actions & Tests', description: 'Test AI, voice, microphone, camera, and diagnostics', section: 'command-centre', keywords: ['test', 'quick', 'ping', 'verify'] },
  { id: 'ai-model', label: 'NVIDIA Nemotron 3.5 Super VL', description: 'Central single LLM model and OpenRouter connection', section: 'intelligence', keywords: ['nemotron', 'openrouter', 'llm', 'model', 'timeout', 'streaming', 'retry'] },
  { id: 'ai-brains', label: '22 Specialist Brains', description: 'Inspect and configure per-brain instructions and temperature', section: 'intelligence', keywords: ['brains', 'router', 'coder', 'debugger', 'researcher', 'temperature', 'prompt'] },
  { id: 'voice-library', label: 'Voice Library', description: 'Browse real ElevenLabs voices, favourites, and recently used', section: 'voice', subTab: 'library', keywords: ['elevenlabs', 'voices', 'library', 'active voice', 'favourites', 'favorites', 'recent'] },
  { id: 'voice-studio', label: 'Voice Preview Studio & Comparison', description: 'Generate cached samples and compare voices side by side', section: 'voice', subTab: 'studio', keywords: ['preview', 'compare', 'comparison', 'sample', 'audio', 'tts', 'regenerate'] },
  { id: 'voice-tuning', label: 'Voice Settings & Language', description: 'Speed, stability, similarity, style, speaker boost, Hinglish', section: 'voice', subTab: 'tuning', keywords: ['speed', 'stability', 'similarity', 'style', 'speaker boost', 'hindi', 'assamese', 'urdu', 'english', 'hinglish', 'delay'] },
  { id: 'voice-convo', label: 'Conversation Modes & Microphone', description: 'Push-to-talk, wake word, continuous mode, and live mic test', section: 'voice', subTab: 'conversation', keywords: ['mic', 'microphone', 'wake word', 'push to talk', 'continuous', 'vad', 'hotkey', 'dsp'] },
  { id: 'voice-personality', label: 'Personality & Response Style', description: 'Warmth, formality, humour, conciseness, emotional expression', section: 'voice', subTab: 'personality', keywords: ['personality', 'warmth', 'formality', 'humor', 'humour', 'conciseness', 'tone', 'style'] },
  { id: 'vision-camera', label: 'Camera Selection & Preview', description: 'Live camera preview, resolution, permissions, and kill switch', section: 'vision', keywords: ['camera', 'webcam', 'preview', 'kill switch', 'mediapipe', 'resolution'] },
  { id: 'vision-gestures', label: 'Hand, Face, Object & Pose Tracking', description: 'Gesture sensitivity, custom gestures, and spatial settings', section: 'vision', keywords: ['hand', 'face', 'pose', 'object', 'gesture'] },
  { id: 'spatial-holo', label: 'Hologram Mode & AR Settings', description: 'Crimson rendering quality, brightness, particles, grid, GLB/GLTF library, and WebXR AR', section: 'spatial', keywords: ['spatial', 'hologram', 'ar', 'augmented reality', 'webxr', 'gltf', 'glb', '3d', 'calibration', 'particles'] },
  { id: 'mem-records', label: 'Memory Records & Search', description: 'Inspect, edit, delete, import, and export saved memories', section: 'memory', keywords: ['memory', 'history', 'recall', 'search', 'delete', 'export', 'import', 'long-term'] },
  { id: 'edu-prefs', label: 'Education Mode & Auto-Switch', description: 'Configure teaching style, depth, citations, revision frequency, and auto-switch', section: 'education', keywords: ['education', 'teacher', 'teach', 'study', 'auto-switch', 'citations', 'revision', 'assessment'] },
  { id: 'mem-privacy', label: 'Private Mode & Sync', description: 'Pause persistence, manage connected devices, offline mode', section: 'memory', keywords: ['private', 'incognito', 'sync', 'devices', 'offline', 'retention', 'wipe'] },
  { id: 'pc-perms', label: 'PC Operator Permissions', description: 'Allowed, ask before action, blocked policies and kill switch', section: 'pc', keywords: ['pc', 'automation', 'operator', 'permissions', 'files', 'scripts', 'browser', 'downloads'] },
  { id: 'pc-audit', label: 'Automation Audit Chain', description: 'Hash-chained action history and undo controls', section: 'pc', keywords: ['audit', 'undo', 'history', 'macros', 'kill switch'] },
  { id: 'sec-keys', label: 'AI Providers, All OpenRouter Models & Vault', description: 'NVIDIA Direct primary, choose any of 600+ OpenRouter models, ElevenLabs API key, and Voice ID', section: 'security', keywords: ['api', 'key', 'secret', 'vault', 'openrouter', 'nvidia', 'direct', 'failover', 'provider', 'models', 'catalog', 'claude', 'gpt', 'gemini', 'deepseek', 'elevenlabs', 'voice id', 'encryption', 'security'] },
  { id: 'app-sphere', label: 'Atomic Particle Sphere Studio', description: 'Customize sphere density, orbits, layers, palettes, and speed', section: 'appearance', keywords: ['sphere', 'particle', 'orbital', 'color', 'palette', 'threejs', 'glow', 'layers'] },
  { id: 'app-ui', label: 'Theme, Density, Motion & Sound', description: 'Crimson accent, compact density, reduced motion, chimes', section: 'appearance', keywords: ['theme', 'crimson', 'accent', 'density', 'motion', 'reduced motion', 'sound', 'chime', 'clock', 'notifications'] },
  { id: 'diag-sys', label: 'System Resources & Hardware', description: 'Real CPU, RAM, WebGL renderer, and target hardware profile', section: 'diagnostics', keywords: ['cpu', 'ram', 'memory', 'gpu', 'webgl', 'hardware', 'ryzen', 'rtx', 'network', 'performance'] },
  { id: 'diag-adv', label: 'Latency Profiler, Logs & Cache', description: 'Per-stage timings, redacted logs, and cache clearing', section: 'diagnostics', keywords: ['latency', 'ttft', 'logs', 'audit', 'cache', 'clear', 'profiler'] },
  { id: 'int-apps', label: 'Integrations & Connected Apps', description: 'Google Ecosystem, Spotify, WhatsApp, Telegram, Discord, Slack, GitHub, Notion, Browser & Windows', section: 'integrations', keywords: ['integrations', 'google', 'gmail', 'calendar', 'drive', 'docs', 'sheets', 'slides', 'whatsapp', 'telegram', 'discord', 'slack', 'spotify', 'music', 'instagram', 'github', 'notion', 'browser', 'chrome', 'windows', 'connected apps'] },
  { id: 'int-workflows', label: 'Cross-App Workflows & Audit', description: 'Create, dry-run, and audit permission-gated automations across connected apps', section: 'workflows', keywords: ['workflow', 'automation', 'trigger', 'email', 'invoice', 'audit', 'dry run'] },
  { id: 'db-backup', label: 'Database, Neon Sync & Backups', description: 'Local SQLite status, Neon PostgreSQL sync, backup export/restore, security wipe', section: 'database-sync', keywords: ['database', 'sqlite', 'neon', 'postgres', 'backup', 'restore', 'sync', 'export'] },
];

export function mapLegacyTabToSection(tab?: SettingsTab): SettingsSectionId {
  if (!tab) return 'command-centre';
  switch (tab) {
    case 'ai':
    case 'brains':
    case 'models':
      return 'intelligence';
    case 'workflows':
      return 'workflows';
    case 'voice':
    case 'voice-intel':
    case 'emotions':
      return 'voice';
    case 'vision':
    case 'camera-vision':
      return 'vision';
    case 'spatial':
    case 'hologram':
    case 'ar':
      return 'spatial';
    case 'database':
      return 'database-sync';
    case 'privacy':
      return 'memory';
    case 'integrations':
    case 'connections':
      return 'integrations';
    case 'security':
    case 'api-secrets':
    case 'vault':
      return 'security';
    case 'studio':
    case 'appearance':
    case 'animation':
      return 'appearance';
    case 'performance':
    case 'latency':
    case 'logs':
      return 'diagnostics';
    case 'general':
    default:
      return 'command-centre';
  }
}
