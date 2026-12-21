import type { ComponentType } from 'react';
import {
  Activity,
  Brain,
  Camera,
  Cpu,
  Database,
  Info,
  PlugZap,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  Volume2,
} from 'lucide-react';
import type { SettingsTab } from '../SettingsPanel';

export type SettingsSectionId =
  | 'command-centre'
  | 'cognitive'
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
    id: 'appearance',
    label: 'General & Appearance',
    shortLabel: 'General',
    description: 'Interface theme, AtomicSphere studio, layout density, motion, sound, and operational overview',
    icon: SlidersHorizontal,
    group: 'core',
  },
  {
    id: 'intelligence',
    label: 'Intelligence',
    shortLabel: 'Intelligence',
    description: 'NVIDIA Direct, OpenRouter catalog, 22 specialist brains, and Learning Mode preferences',
    icon: Brain,
    group: 'core',
  },
  {
    id: 'cognitive',
    label: 'Cognitive Intelligence',
    shortLabel: 'Cognitive',
    description: 'Self-awareness, emotion engine, metacognition, continuous learning, reflection, proactive limits & privacy',
    icon: Cpu,
    group: 'core',
  },
  {
    id: 'voice',
    label: 'Voice & Personality',
    shortLabel: 'Voice & Personality',
    description: 'ElevenLabs library, preview studio, language, wake word, standby, mic, and tone',
    icon: Volume2,
    group: 'core',
  },
  {
    id: 'vision',
    label: 'Vision & Spatial',
    shortLabel: 'Vision & Spatial',
    description: 'Camera pipeline, tracking, custom gestures, hologram rendering, GLB/GLTF, and WebXR AR',
    icon: Camera,
    group: 'capabilities',
  },
  {
    id: 'integrations',
    label: 'Integrations',
    shortLabel: 'Integrations',
    description: 'Google Ecosystem, Spotify, WhatsApp, Telegram, Discord, Slack, GitHub, Notion & Windows health',
    icon: PlugZap,
    group: 'capabilities',
  },
  {
    id: 'memory',
    label: 'Memory',
    shortLabel: 'Memory',
    description: 'Long-term recall, private mode, SQLite storage, optional Neon sync, and backup/restore',
    icon: Database,
    group: 'capabilities',
  },
  {
    id: 'pc',
    label: 'Automation',
    shortLabel: 'Automation',
    description: 'Desktop operator permissions, file access, cross-app workflows, audit chain, and kill switch',
    icon: Terminal,
    group: 'capabilities',
  },
  {
    id: 'security',
    label: 'Security & Privacy',
    shortLabel: 'Security & Privacy',
    description: 'Encrypted AES-256-GCM Key Vault, AI providers, security audit, and emergency stop controls',
    icon: ShieldCheck,
    group: 'system',
  },
  {
    id: 'diagnostics',
    label: 'Performance & Diagnostics',
    shortLabel: 'Performance & Diagnostics',
    description: 'CPU, RAM, WebGL renderer, latency profiler, logs, and cache management',
    icon: Activity,
    group: 'system',
  },
  {
    id: 'about',
    label: 'About',
    shortLabel: 'About',
    description: 'Version details, architecture credits, reset controls, and setup wizard',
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
  { id: 'app-sphere', label: 'Atomic Particle Sphere Studio', description: 'Customize sphere density, orbits, layers, palettes, and speed', section: 'appearance', keywords: ['sphere', 'particle', 'orbital', 'color', 'palette', 'threejs', 'glow', 'layers'] },
  { id: 'app-ui', label: 'Theme, Density, Motion & Sound', description: 'Crimson accent, compact density, reduced motion, chimes', section: 'appearance', keywords: ['theme', 'crimson', 'accent', 'density', 'motion', 'reduced motion', 'sound', 'chime', 'clock', 'notifications', 'general'] },
  { id: 'cc-status', label: 'System Status Overview', description: 'Live AI, voice, camera, memory, and PC operator checks', section: 'appearance', subTab: 'overview', keywords: ['overview', 'status', 'health', 'dashboard'] },
  { id: 'ai-model', label: 'NVIDIA Direct & OpenRouter Models', description: 'Central LLM model routing, Nemotron, failover, and streaming', section: 'intelligence', keywords: ['nemotron', 'openrouter', 'nvidia', 'llm', 'model', 'timeout', 'streaming', 'retry'] },
  { id: 'ai-brains', label: '22 Specialist Brains', description: 'Inspect and configure per-brain instructions and temperature', section: 'intelligence', keywords: ['brains', 'router', 'coder', 'debugger', 'researcher', 'temperature', 'prompt'] },
  { id: 'cog-core', label: 'Cognitive Intelligence & Self-Awareness', description: 'Self-model, situational awareness, attention, metacognition, emotion engine, learning, reflection, proactive mode', section: 'cognitive', keywords: ['cognitive', 'self-awareness', 'metacognition', 'emotion', 'intensity', 'learning', 'reflection', 'self-improvement', 'proactive', 'quiet hours', 'attention', 'consciousness'] },
  { id: 'edu-prefs', label: 'Learning Mode & Auto-Switch', description: 'Configure teaching style, depth, citations, revision frequency, and auto-switch', section: 'intelligence', subTab: 'education', keywords: ['education', 'learning', 'teacher', 'teach', 'study', 'auto-switch', 'citations', 'revision', 'assessment'] },
  { id: 'voice-library', label: 'Voice Library', description: 'Browse real ElevenLabs voices, favourites, and recently used', section: 'voice', subTab: 'library', keywords: ['elevenlabs', 'voices', 'library', 'active voice', 'favourites', 'favorites', 'recent'] },
  { id: 'voice-studio', label: 'Voice Preview Studio & Comparison', description: 'Generate cached samples and compare voices side by side', section: 'voice', subTab: 'studio', keywords: ['preview', 'compare', 'comparison', 'sample', 'audio', 'tts', 'regenerate'] },
  { id: 'voice-tuning', label: 'Voice Settings & Language', description: 'Speed, stability, similarity, style, speaker boost, Hinglish', section: 'voice', subTab: 'tuning', keywords: ['speed', 'stability', 'similarity', 'style', 'speaker boost', 'hindi', 'assamese', 'urdu', 'english', 'hinglish', 'delay'] },
  { id: 'voice-convo', label: 'Conversation Modes, Wake Word & Mic', description: 'Push-to-talk, wake word, standby, continuous mode, and live mic test', section: 'voice', subTab: 'conversation', keywords: ['mic', 'microphone', 'wake word', 'standby', 'push to talk', 'continuous', 'vad', 'hotkey', 'dsp'] },
  { id: 'voice-personality', label: 'Personality & Response Style', description: 'Warmth, formality, humour, conciseness, emotional expression', section: 'voice', subTab: 'personality', keywords: ['personality', 'warmth', 'formality', 'humor', 'humour', 'conciseness', 'tone', 'style'] },
  { id: 'vision-camera', label: 'Camera Selection & Preview', description: 'Live camera preview, resolution, permissions, and kill switch', section: 'vision', subTab: 'camera', keywords: ['camera', 'webcam', 'preview', 'kill switch', 'mediapipe', 'resolution'] },
  { id: 'vision-gestures', label: 'Hand, Face, Object & Pose Tracking', description: 'Gesture sensitivity, custom gestures, and spatial settings', section: 'vision', subTab: 'camera', keywords: ['hand', 'face', 'pose', 'object', 'gesture'] },
  { id: 'spatial-holo', label: 'Hologram Mode & AR Settings', description: 'Crimson rendering quality, brightness, particles, grid, GLB/GLTF library, and WebXR AR', section: 'vision', subTab: 'spatial', keywords: ['spatial', 'hologram', 'ar', 'augmented reality', 'webxr', 'gltf', 'glb', '3d', 'calibration', 'particles'] },
  { id: 'int-apps', label: 'Integrations & Connected Apps', description: 'Google Ecosystem, Spotify, WhatsApp, Telegram, Discord, Slack, GitHub, Notion, Browser & Windows', section: 'integrations', keywords: ['integrations', 'google', 'gmail', 'calendar', 'drive', 'docs', 'sheets', 'slides', 'whatsapp', 'telegram', 'discord', 'slack', 'spotify', 'music', 'instagram', 'github', 'notion', 'browser', 'chrome', 'windows'] },
  { id: 'mem-records', label: 'Memory Records & Sync', description: 'Inspect, edit, delete, import, export, and sync saved memories', section: 'memory', subTab: 'recall', keywords: ['memory', 'history', 'recall', 'search', 'delete', 'export', 'import', 'long-term', 'private'] },
  { id: 'db-backup', label: 'Database, Neon Sync & Backups', description: 'Local SQLite status, Neon PostgreSQL sync, backup export/restore', section: 'memory', subTab: 'database', keywords: ['database', 'sqlite', 'neon', 'postgres', 'backup', 'restore', 'sync'] },
  { id: 'pc-perms', label: 'PC Operator Permissions', description: 'Allowed, ask before action, blocked policies and kill switch', section: 'pc', subTab: 'desktop', keywords: ['pc', 'automation', 'operator', 'permissions', 'files', 'scripts', 'browser', 'downloads'] },
  { id: 'int-workflows', label: 'Cross-App Workflows & Audit', description: 'Create, dry-run, and audit permission-gated automations across connected apps', section: 'pc', subTab: 'workflows', keywords: ['workflow', 'automation', 'trigger', 'email', 'invoice', 'audit', 'dry run'] },
  { id: 'sec-keys', label: 'Key Vault & API Providers', description: 'NVIDIA Direct, OpenRouter catalog, ElevenLabs, and encrypted service keys', section: 'security', keywords: ['api', 'key', 'secret', 'vault', 'openrouter', 'nvidia', 'elevenlabs', 'voice id', 'encryption', 'security', 'privacy'] },
  { id: 'diag-sys', label: 'System Resources & Hardware', description: 'Real CPU, RAM, WebGL renderer, and hardware profile', section: 'diagnostics', keywords: ['cpu', 'ram', 'memory', 'gpu', 'webgl', 'hardware', 'network', 'performance'] },
  { id: 'diag-adv', label: 'Latency Profiler, Logs & Cache', description: 'Per-stage timings, redacted logs, and cache clearing', section: 'diagnostics', keywords: ['latency', 'ttft', 'logs', 'audit', 'cache', 'clear', 'profiler'] },
  { id: 'about-info', label: 'About VISION & Reset', description: 'Version details, credits, setup wizard, and full reset', section: 'about', keywords: ['about', 'version', 'reset', 'wizard', 'credits'] },
];

export function mapLegacyTabToSection(tab?: SettingsTab): SettingsSectionId {
  if (!tab) return 'appearance';
  switch (tab) {
    case 'ai':
    case 'brains':
    case 'models':
      return 'intelligence';
    case 'workflows':
      return 'pc';
    case 'voice':
    case 'voice-intel':
    case 'emotions':
      return 'voice';
    case 'vision':
    case 'camera-vision':
    case 'spatial':
    case 'hologram':
    case 'ar':
      return 'vision';
    case 'database':
    case 'privacy':
      return 'memory';
    case 'integrations':
    case 'connections':
      return 'integrations';
    case 'security':
    case 'api-secrets':
    case 'vault':
      return 'security';
    case 'performance':
    case 'latency':
    case 'logs':
      return 'diagnostics';
    case 'studio':
    case 'appearance':
    case 'animation':
    case 'general':
    default:
      return 'appearance';
  }
}

