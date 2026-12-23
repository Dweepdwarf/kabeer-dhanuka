import type { ComponentType } from 'react';
import {
  Activity,
  Brain,
  Cpu,
  Database,
  KeyRound,
  PlugZap,
  SlidersHorizontal,
  Volume2,
} from 'lucide-react';
import type { SettingsTab } from '../SettingsPanel';

export type SettingsSectionId =
  | 'account'
  | 'ai-engine'
  | 'intelligence'
  | 'voice'
  | 'integrations'
  | 'appearance'
  | 'secrets'
  | 'system'
  // Legacy aliases kept so internal deep links route cleanly
  | 'command-centre'
  | 'cognitive'
  | 'memory'
  | 'education'
  | 'workflows'
  | 'pc'
  | 'database-sync'
  | 'security'
  | 'diagnostics'
  | 'about';

export interface SettingsSectionMeta {
  id: 'account' | 'ai-engine' | 'intelligence' | 'voice' | 'integrations' | 'appearance' | 'secrets' | 'system';
  label: string;
  shortLabel: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
  group: 'core' | 'capabilities' | 'system';
}

export const SETTINGS_SECTIONS: SettingsSectionMeta[] = [
  {
    id: 'account',
    label: 'Account & Setup',
    shortLabel: 'Account & Setup',
    description: 'Google sign-in, Neon PostgreSQL sync, local SQLite memory, and backups',
    icon: Database,
    group: 'core',
  },
  {
    id: 'ai-engine',
    label: 'AI Engine (Dual-Brain)',
    shortLabel: 'AI Engine',
    description: 'Online OpenRouter / Offline Ollama & llama.cpp mode, model switching, local downloads & hardware checks',
    icon: Cpu,
    group: 'core',
  },
  {
    id: 'intelligence',
    label: 'AI & Providers',
    shortLabel: 'AI & Providers',
    description: 'OpenRouter, NVIDIA Direct, failover, specialist brains, cognitive and learning preferences',
    icon: Brain,
    group: 'core',
  },
  {
    id: 'voice',
    label: 'Voice & Personality',
    shortLabel: 'Voice',
    description: 'ElevenLabs voices, preview studio, language, wake word, and tone',
    icon: Volume2,
    group: 'core',
  },
  {
    id: 'integrations',
    label: 'Integrations & PC Control',
    shortLabel: 'Integrations',
    description: 'Connected apps, Windows PC Agent pairing, workflows, permissions, and kill switch',
    icon: PlugZap,
    group: 'capabilities',
  },
  {
    id: 'appearance',
    label: 'Appearance',
    shortLabel: 'Appearance',
    description: 'AtomicSphere studio, accent colors, density, motion, and sound',
    icon: SlidersHorizontal,
    group: 'system',
  },
  {
    id: 'secrets',
    label: 'Secrets & API Keys',
    shortLabel: 'Secrets',
    description: 'Manage only required credentials: AI providers, ElevenLabs voice, PC Agent, and Neon URL',
    icon: KeyRound,
    group: 'system',
  },
  {
    id: 'system',
    label: 'System',
    shortLabel: 'System',
    description: 'Status overview, diagnostics, latency, privacy & safety, setup wizard, and reset',
    icon: Activity,
    group: 'system',
  },
];

export interface SettingsSearchItem {
  id: string;
  label: string;
  description: string;
  section: SettingsSectionMeta['id'];
  subTab?: string;
  keywords: string[];
}

export const SETTINGS_SEARCH_INDEX: SettingsSearchItem[] = [
  { id: 'db-backup', label: 'Database, Neon Sync & Backups', description: 'Google scope, Neon PostgreSQL URL, SQLite status, export/restore', section: 'account', subTab: 'database', keywords: ['neon', 'database', 'sqlite', 'postgres', 'google', 'sync', 'backup', 'restore'] },
  { id: 'mem-records', label: 'Memory Records & Privacy', description: 'Inspect, edit, delete, and manage saved memories and private mode', section: 'account', subTab: 'memory', keywords: ['memory', 'recall', 'history', 'private'] },
  { id: 'ai-engine-dual', label: 'AI Engine (Online / Offline)', description: 'Switch between OpenRouter cloud and offline Qwen3.5 / Ollama models, offline lock & VRAM settings', section: 'ai-engine', keywords: ['offline', 'online', 'ollama', 'llama', 'qwen', 'qwen3.5', 'dual', 'brain', 'engine', 'local', 'vram', 'switch model', 'auto fallback'] },
  { id: 'ai-model', label: 'AI Providers & Models', description: 'NVIDIA Direct, OpenRouter catalog, failover, and 22 brains', section: 'intelligence', subTab: 'models', keywords: ['nemotron', 'openrouter', 'nvidia', 'llm', 'model', 'api', 'key', 'brains'] },
  { id: 'cog-core', label: 'Cognitive Intelligence', description: 'Self-awareness, emotion engine, learning, reflection, proactive mode', section: 'intelligence', subTab: 'cognitive', keywords: ['cognitive', 'emotion', 'learning', 'reflection', 'proactive'] },
  { id: 'edu-prefs', label: 'Learning Mode', description: 'Teaching style, depth, citations, and revision preferences', section: 'intelligence', subTab: 'education', keywords: ['education', 'teacher', 'study', 'quiz'] },
  { id: 'voice-library', label: 'Voice Library & Tuning', description: 'ElevenLabs voices, preview studio, speed, language, wake word', section: 'voice', subTab: 'library', keywords: ['elevenlabs', 'voice', 'wake word', 'mic', 'tts', 'hindi', 'english', 'personality'] },
  { id: 'int-apps', label: 'Connected Apps & PC Agent', description: 'Google Workspace, Spotify, WhatsApp, Discord, GitHub, Notion, Windows launcher', section: 'integrations', subTab: 'apps', keywords: ['integrations', 'google', 'gmail', 'spotify', 'whatsapp', 'discord', 'telegram', 'github', 'notion', 'pc agent', 'open app'] },
  { id: 'pc-perms', label: 'PC Operator Permissions', description: 'Allowlist, ask-before-action policies, audit chain, and kill switch', section: 'integrations', subTab: 'desktop', keywords: ['pc', 'automation', 'permissions', 'kill switch', 'windows'] },
  { id: 'int-workflows', label: 'Cross-App Workflows', description: 'Create and audit permission-gated automations across connected apps', section: 'integrations', subTab: 'workflows', keywords: ['workflow', 'automation', 'trigger'] },
  { id: 'app-sphere', label: 'AtomicSphere & Theme', description: 'Customize sphere density, orbits, colors, density, and motion', section: 'appearance', keywords: ['sphere', 'particle', 'theme', 'color', 'density', 'motion', 'sound'] },
  { id: 'diag-sys', label: 'Status & Diagnostics', description: 'System checks, CPU, RAM, latency profiler, and logs', section: 'system', subTab: 'diagnostics', keywords: ['diagnostics', 'cpu', 'ram', 'latency', 'logs', 'status', 'overview'] },
  { id: 'sec-vault', label: 'Secrets & API Keys', description: 'Only required keys: NVIDIA, OpenRouter, ElevenLabs, PC Agent, Neon URL', section: 'secrets', keywords: ['secrets', 'api', 'key', 'token', 'nvidia', 'openrouter', 'elevenlabs', 'neon', 'pc agent', 'vault'] },
  { id: 'sec-keys', label: 'Privacy & Safety', description: 'Encrypted vault, API routing, and emergency stop controls', section: 'system', subTab: 'security', keywords: ['security', 'privacy', 'vault', 'api', 'key', 'secret', 'safety'] },
  { id: 'about-info', label: 'About & Setup Wizard', description: 'Version details, setup wizard, and full reset', section: 'system', subTab: 'about', keywords: ['about', 'wizard', 'reset', 'version'] },
];

export function mapLegacyTabToSection(tab?: SettingsTab): SettingsSectionMeta['id'] {
  if (!tab) return 'account';
  switch (tab) {
    case 'database':
    case 'privacy':
      return 'account';
    case 'ai-engine':
      return 'ai-engine';
    case 'ai':
    case 'brains':
    case 'models':
      return 'intelligence';
    case 'voice':
    case 'voice-intel':
    case 'emotions':
      return 'voice';
    case 'integrations':
    case 'connections':
    case 'workflows':
      return 'integrations';
    case 'studio':
    case 'appearance':
    case 'animation':
    case 'general':
      return 'appearance';
    case 'api-secrets':
    case 'vault':
      return 'secrets';
    case 'security':
    case 'performance':
    case 'latency':
    case 'logs':
    default:
      return 'system';
  }
}
