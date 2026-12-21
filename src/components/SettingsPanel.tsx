import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CameraOff,
  Check,
  Loader2,
  Menu,
  Mic,
  MicOff,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  VolumeX,
  X,
} from 'lucide-react';
import type { MicPrivacyInfo } from '../services/voiceEngine';
import { visionOrchestrator } from '../services/vision/VisionOrchestrator';
import type {
  EmotionKey,
  GestureBinding,
  JarvisSettings,
  SphereState,
} from '../types/jarvis';
import {
  mapLegacyTabToSection,
  SETTINGS_SEARCH_INDEX,
  SETTINGS_SECTIONS,
  type SettingsSectionId,
} from './settings/settingsRegistry';
import { CommandCentreView } from './settings/CommandCentreView';
import { IntelligenceView } from './settings/IntelligenceView';
import { VoicePersonalityView } from './settings/VoicePersonalityView';
import { Phase6VisionPanel } from './settings/Phase6VisionPanel';
import { SpatialInterfaceSettings } from './settings/SpatialInterfaceSettings';
import { MemorySyncPanel } from './settings/MemorySyncPanel';
import { PcControlPanel } from './settings/PcControlPanel';
import { ApiSecretsPanel } from './settings/ApiSecretsPanel';
import { AiProvidersPanel } from './settings/AiProvidersPanel';
import { AppearanceExperienceView } from './settings/AppearanceExperienceView';
import { PerformanceDiagnosticsView } from './settings/PerformanceDiagnosticsView';
import { AboutVisionView } from './settings/AboutVisionView';
import { EducationSettingsView } from './education/EducationSettingsView';
import { IntegrationsCentrePanel } from './settings/IntegrationsCentrePanel';
import { WorkflowsPanel } from './settings/WorkflowsPanel';
import { DatabaseSettingsSection } from './DatabaseSettingsSection';
import { SecuritySettingsSection } from './SecuritySettingsSection';
import { CognitiveSettingsView } from './settings/CognitiveSettingsView';

interface SettingsPanelProps {
  settings: JarvisSettings;
  emotion: EmotionKey;
  sphereState: SphereState;
  gestures: GestureBinding[];
  micActive: boolean;
  micPrivacyInfo?: MicPrivacyInfo;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onToggleMasterMic?: () => void;
  onToggleGesture: (id: string) => void;
  onDisableMic: () => void;
  onEnterFloatingMode: () => void;
  onResetAll: () => void;
  onOpenSetupWizard: () => void;
  onCredentialsChanged?: () => void;
  onRunSphereCommand?: (prompt: string) => string | null;
  initialTab?: SettingsTab;
}

// Preserved union type so existing callers compile cleanly
export type SettingsTab =
  | 'ai'
  | 'brains'
  | 'vault'
  | 'studio'
  | 'performance'
  | 'latency'
  | 'logs'
  | 'general'
  | 'appearance'
  | 'animation'
  | 'vision'
  | 'voice'
  | 'voice-intel'
  | 'emotions'
  | 'privacy'
  | 'models'
  | 'integrations'
  | 'database'
  | 'security'
  | 'connections'
  | 'workflows'
  | 'api-secrets'
  | 'camera-vision'
  | 'spatial'
  | 'hologram'
  | 'ar';

type SaveIndicatorState = 'idle' | 'saving' | 'saved' | 'error';

const GROUP_LABELS: Record<'core' | 'capabilities' | 'system', string> = {
  core: 'Core',
  capabilities: 'Capabilities',
  system: 'System',
};

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  settings,
  emotion,
  sphereState,
  micActive,
  onUpdateSettings,
  onToggleMasterMic,
  onDisableMic,
  onResetAll,
  onOpenSetupWizard,
  onCredentialsChanged,
  onRunSphereCommand,
  initialTab,
}) => {
  const [section, setSection] = useState<SettingsSectionId>(() => mapLegacyTabToSection(initialTab));
  const [voiceSubTab, setVoiceSubTab] = useState<string | undefined>(undefined);
  const [generalSubTab, setGeneralSubTab] = useState<'appearance' | 'overview'>('appearance');
  const [intelSubTab, setIntelSubTab] = useState<'models' | 'education'>('models');
  const [visionSubTab, setVisionSubTab] = useState<'camera' | 'spatial'>(() =>
    initialTab === 'spatial' || initialTab === 'hologram' || initialTab === 'ar' ? 'spatial' : 'camera',
  );
  const [memorySubTab, setMemorySubTab] = useState<'recall' | 'database'>(() =>
    initialTab === 'database' ? 'database' : 'recall',
  );
  const [automationSubTab, setAutomationSubTab] = useState<'desktop' | 'workflows'>(() =>
    initialTab === 'workflows' ? 'workflows' : 'desktop',
  );
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Global search
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Quick settings drawer
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickSilentMode, setQuickSilentMode] = useState(false);
  const [quickPrivateMode, setQuickPrivateMode] = useState(false);
  const [quickNotice, setQuickNotice] = useState<string | null>(null);

  // Global save indicator
  const [saveState, setSaveState] = useState<SaveIndicatorState>('idle');
  const saveTimeoutRef = useRef<number | null>(null);

  const handleSaveStateChange = useCallback((next: SaveIndicatorState) => {
    setSaveState(next);
    if (saveTimeoutRef.current !== null) {
      window.clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    if (next === 'saved') {
      saveTimeoutRef.current = window.setTimeout(() => setSaveState('idle'), 2800);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (saveTimeoutRef.current !== null) window.clearTimeout(saveTimeoutRef.current);
    };
  }, []);

  // Sync quick drawer toggles with server when opened
  useEffect(() => {
    if (!quickOpen) return;
    setQuickNotice(null);
    Promise.all([
      fetch('/api/v2/voice/settings').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/v2/memory/private-mode').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([vJson, pJson]) => {
      if (vJson?.settings) setQuickSilentMode(Boolean(vJson.settings.silentTextMode));
      if (typeof pJson?.privateMode === 'boolean') setQuickPrivateMode(pJson.privateMode);
    });
  }, [quickOpen]);

  // Keyboard shortcuts: Ctrl+K / Cmd+K or / opens global settings search, Escape closes overlays
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
        setTimeout(() => searchInputRef.current?.focus(), 30);
        return;
      }
      if (e.key === '/' && !isInput && !searchOpen) {
        e.preventDefault();
        setSearchOpen(true);
        setTimeout(() => searchInputRef.current?.focus(), 30);
        return;
      }
      if (e.key === 'Escape') {
        if (searchOpen) setSearchOpen(false);
        else if (quickOpen) setQuickOpen(false);
        else if (mobileNavOpen) setMobileNavOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileNavOpen, quickOpen, searchOpen]);

  const navigate = useCallback((nextSection: SettingsSectionId, subTab?: string) => {
    setSection(nextSection);
    if (nextSection === 'voice') setVoiceSubTab(subTab);
    if (nextSection === 'appearance' && (subTab === 'appearance' || subTab === 'overview')) {
      setGeneralSubTab(subTab);
    }
    if (nextSection === 'intelligence' && (subTab === 'models' || subTab === 'education')) {
      setIntelSubTab(subTab);
    }
    if (nextSection === 'vision' && (subTab === 'camera' || subTab === 'spatial')) {
      setVisionSubTab(subTab);
    }
    if (nextSection === 'memory' && (subTab === 'recall' || subTab === 'database')) {
      setMemorySubTab(subTab);
    }
    if (nextSection === 'pc' && (subTab === 'desktop' || subTab === 'workflows')) {
      setAutomationSubTab(subTab);
    }
    setMobileNavOpen(false);
    setSearchOpen(false);
    setSearchQuery('');
  }, []);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return SETTINGS_SEARCH_INDEX.slice(0, 8);
    return SETTINGS_SEARCH_INDEX.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.keywords.some((k) => k.toLowerCase().includes(q)),
    );
  }, [searchQuery]);

  const activeMeta = useMemo(
    () => SETTINGS_SECTIONS.find((s) => s.id === section) ?? SETTINGS_SECTIONS[0],
    [section],
  );

  const groupedSections = useMemo(() => {
    return (['core', 'capabilities', 'system'] as const).map((group) => ({
      group,
      label: GROUP_LABELS[group],
      items: SETTINGS_SECTIONS.filter((s) => s.group === group),
    }));
  }, []);

  // Scoped CSS variable override so Settings renders in obsidian + crimson without changing main app theme
  const crimsonScopeStyle = {
    '--jarvis-accent': '#DC2626',
    '--jarvis-accent-soft': '#EF4444',
    '--jarvis-accent-tint': 'rgba(220, 38, 38, 0.14)',
    '--jarvis-accent-glow': 'rgba(220, 38, 38, 0.24)',
  } as React.CSSProperties;

  const handleToggleQuickSilent = async () => {
    const next = !quickSilentMode;
    setQuickSilentMode(next);
    handleSaveStateChange('saving');
    try {
      const res = await fetch('/api/v2/voice/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ silentTextMode: next }),
      });
      if (!res.ok) throw new Error('Failed');
      handleSaveStateChange('saved');
    } catch {
      setQuickSilentMode(!next);
      handleSaveStateChange('error');
    }
  };

  const handleToggleQuickPrivate = async () => {
    const next = !quickPrivateMode;
    setQuickPrivateMode(next);
    handleSaveStateChange('saving');
    try {
      const res = await fetch('/api/v2/memory/private-mode', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ privateMode: next }),
      });
      if (!res.ok) throw new Error('Failed');
      handleSaveStateChange('saved');
    } catch {
      setQuickPrivateMode(!next);
      handleSaveStateChange('error');
    }
  };

  const handleEmergencyCameraKill = async () => {
    try {
      visionOrchestrator.stopAll();
    } catch {
      // continue to server kill switch
    }
    await fetch('/api/integrations/emergency-stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Emergency stop triggered from Quick Settings.' }),
    }).catch(() => {});
    await fetch('/api/phase6/kill-switch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engaged: true }),
    }).catch(() => {});
    setQuickNotice('Emergency stop engaged: camera, AI queue & automation halted.');
  };

  const handleWrappedUpdateSettings = useCallback(
    (patch: Partial<JarvisSettings>) => {
      onUpdateSettings(patch);
      handleSaveStateChange('saved');
    },
    [handleSaveStateChange, onUpdateSettings],
  );

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between">
      <div className="flex min-h-0 flex-1 flex-col">
        {/* Wordmark */}
        <div className="flex items-center justify-between px-4 pt-5 pb-4">
          <div className="flex items-center gap-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[#DC2626]" />
            <div>
              <div className="text-[13px] font-semibold tracking-[0.06em] text-[#F2F2F5]">
                VISION
              </div>
              <div className="text-[10px] uppercase tracking-[0.14em] text-[#6E6E78]">
                Control Centre
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation"
            className="rounded-lg p-1 text-[#8B8B96] hover:text-[#F2F2F5] md:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search trigger */}
        <div className="px-3 pb-3">
          <button
            type="button"
            onClick={() => {
              setSearchOpen(true);
              setTimeout(() => searchInputRef.current?.focus(), 30);
            }}
            className="flex w-full items-center justify-between rounded-lg border border-white/[0.07] bg-[#0B0B0F] px-3 py-2 text-[12px] text-[#8B8B96] transition hover:border-white/[0.14] hover:text-[#D4D4DC]"
          >
            <span className="inline-flex items-center gap-2">
              <Search className="h-3.5 w-3.5" />
              Search settings…
            </span>
            <kbd className="font-mono text-[10px] text-[#6E6E78]">⌘K</kbd>
          </button>
        </div>

        {/* Grouped 10-section nav */}
        <nav aria-label="Settings sections" className="flex-1 overflow-y-auto px-2.5 pb-4">
          {groupedSections.map(({ group, label, items }) => (
            <div key={group} className="mb-4 last:mb-0">
              <div className="px-2.5 pb-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-[#5C5C66]">
                {label}
              </div>
              <div className="space-y-0.5">
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = section === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.id)}
                      className={`group relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12.5px] transition ${
                        active
                          ? 'bg-white/[0.06] font-medium text-[#F2F2F5]'
                          : 'text-[#8B8B96] hover:bg-white/[0.03] hover:text-[#E4E4EA]'
                      }`}
                    >
                      {active && (
                        <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-[#DC2626]" />
                      )}
                      <Icon
                        className={`h-4 w-4 shrink-0 transition ${
                          active ? 'text-[#EF4444]' : 'text-[#6E6E78] group-hover:text-[#A1A1AA]'
                        }`}
                      />
                      <span className="truncate">{item.shortLabel}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      {/* Bottom Quick Settings button */}
      <div className="border-t border-white/[0.068] p-3">
        <button
          type="button"
          onClick={() => setQuickOpen(true)}
          className="flex w-full items-center justify-between rounded-lg border border-white/[0.07] bg-[#0B0B0F] px-3 py-2 text-[12px] font-medium text-[#D4D4DC] transition hover:border-[#DC2626]/40 hover:text-[#F2F2F5]"
        >
          <span className="inline-flex items-center gap-2">
            <SlidersHorizontal className="h-3.5 w-3.5 text-[#EF4444]" />
            Quick Settings
          </span>
          <span className="text-[10px] text-[#6E6E78]">Controls</span>
        </button>
      </div>
    </div>
  );

  return (
    <div
      style={crimsonScopeStyle}
      className="relative flex h-full w-full bg-[#050507] text-[#F2F2F5]"
    >
      {/* Desktop sidebar */}
      <aside className="hidden w-60 shrink-0 border-r border-white/[0.068] bg-[#07070A] md:block">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over nav */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <button
            type="button"
            aria-label="Close settings menu"
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-black/70"
          />
          <aside className="absolute left-0 top-0 bottom-0 w-64 border-r border-white/[0.08] bg-[#07070A]">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main pane */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean 1-row top bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-white/[0.068] px-4 md:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open settings sections"
              className="rounded-lg border border-white/[0.08] p-1.5 text-[#A1A1AA] hover:text-[#F2F2F5] md:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-[13px]">
              <span className="hidden text-[#6E6E78] sm:inline">Settings</span>
              <span className="hidden text-[#3F3F46] sm:inline">/</span>
              <span className="truncate font-medium text-[#F2F2F5]">{activeMeta.label}</span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {/* Save indicator */}
            <div className="hidden items-center gap-1.5 text-[11px] sm:flex">
              {saveState === 'saving' ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin text-[#A1A1AA]" />
                  <span className="text-[#A1A1AA]">Saving…</span>
                </>
              ) : saveState === 'saved' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="text-emerald-400">All changes saved</span>
                </>
              ) : saveState === 'error' ? (
                <span className="text-[#EF4444]">Save failed</span>
              ) : (
                <span className="text-[#6E6E78]">Synced locally</span>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setSearchOpen(true);
                setTimeout(() => searchInputRef.current?.focus(), 30);
              }}
              aria-label="Search settings"
              className="rounded-lg border border-white/[0.08] p-1.5 text-[#8B8B96] hover:text-[#F2F2F5] md:hidden"
            >
              <Search className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Responsive section content */}
        <main className="min-h-0 flex-1 overflow-y-auto px-5 py-7 md:px-10 md:py-9">
          <div className="mx-auto w-full max-w-5xl">
            {(section === 'appearance' || section === 'command-centre') && (
              <div className="space-y-6">
                <SubTabBar
                  items={[
                    { id: 'appearance', label: 'Appearance & Sphere Studio' },
                    { id: 'overview', label: 'System Overview' },
                  ]}
                  active={generalSubTab}
                  onSelect={(id) => setGeneralSubTab(id as 'appearance' | 'overview')}
                />
                {generalSubTab === 'appearance' ? (
                  <AppearanceExperienceView
                    settings={settings}
                    emotion={emotion}
                    sphereState={sphereState}
                    onUpdateSettings={handleWrappedUpdateSettings}
                    onRunSphereCommand={onRunSphereCommand}
                  />
                ) : (
                  <CommandCentreView micActive={micActive} onNavigate={navigate} />
                )}
              </div>
            )}
            {(section === 'intelligence' || section === 'education') && (
              <div className="space-y-6">
                <SubTabBar
                  items={[
                    { id: 'models', label: 'Models & 22 Brains' },
                    { id: 'education', label: 'Learning Mode' },
                  ]}
                  active={intelSubTab}
                  onSelect={(id) => setIntelSubTab(id as 'models' | 'education')}
                />
                {intelSubTab === 'models' ? (
                  <IntelligenceView
                    onOpenSecurity={() => navigate('security')}
                    onSaveStateChange={handleSaveStateChange}
                  />
                ) : (
                  <EducationSettingsView onSaveStateChange={handleSaveStateChange} />
                )}
              </div>
            )}
            {section === 'cognitive' && (
              <CognitiveSettingsView onSaveStateChange={handleSaveStateChange} />
            )}
            {section === 'voice' && (
              <VoicePersonalityView
                initialSubTab={voiceSubTab}
                onOpenSecurity={() => navigate('security')}
                onSaveStateChange={handleSaveStateChange}
              />
            )}
            {(section === 'vision' || section === 'spatial') && (
              <div className="space-y-6">
                <SubTabBar
                  items={[
                    { id: 'camera', label: 'Camera & Tracking' },
                    { id: 'spatial', label: 'Spatial & AR' },
                  ]}
                  active={visionSubTab}
                  onSelect={(id) => setVisionSubTab(id as 'camera' | 'spatial')}
                />
                {visionSubTab === 'camera' ? (
                  <div className="space-y-6">
                    <div className="border-b border-white/[0.068] pb-5">
                      <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
                        Spatial Perception
                      </p>
                      <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
                        Vision &amp; Camera
                      </h2>
                      <p className="mt-1.5 text-[13px] text-[#8B8B96]">
                        Camera controls, hand/face/object/pose tracking, custom gestures, and emergency camera kill switch.
                      </p>
                    </div>
                    <Phase6VisionPanel />
                  </div>
                ) : (
                  <SpatialInterfaceSettings />
                )}
              </div>
            )}
            {(section === 'memory' || section === 'database-sync') && (
              <div className="space-y-6">
                <SubTabBar
                  items={[
                    { id: 'recall', label: 'Memory & Privacy' },
                    { id: 'database', label: 'Database & Backup' },
                  ]}
                  active={memorySubTab}
                  onSelect={(id) => setMemorySubTab(id as 'recall' | 'database')}
                />
                {memorySubTab === 'recall' ? (
                  <div className="space-y-6">
                    <div className="border-b border-white/[0.068] pb-5">
                      <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
                        Local Persistence
                      </p>
                      <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
                        Memory &amp; Personalization
                      </h2>
                      <p className="mt-1.5 text-[13px] text-[#8B8B96]">
                        Review, search, edit, export, and control long-term memory records and private mode.
                      </p>
                    </div>
                    <MemorySyncPanel />
                  </div>
                ) : (
                  <div className="space-y-6">
                    <div className="border-b border-white/[0.068] pb-5">
                      <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
                        Storage &amp; Sync
                      </p>
                      <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
                        Database &amp; Backups
                      </h2>
                      <p className="mt-1.5 text-[13px] text-[#8B8B96]">
                        Local SQLite storage, optional Neon PostgreSQL sync, and backup/restore bundles.
                      </p>
                    </div>
                    <DatabaseSettingsSection />
                  </div>
                )}
              </div>
            )}
            {section === 'integrations' && (
              <IntegrationsCentrePanel onOpenKeyVault={() => navigate('security')} />
            )}
            {(section === 'pc' || section === 'workflows') && (
              <div className="space-y-6">
                <SubTabBar
                  items={[
                    { id: 'desktop', label: 'Desktop Control' },
                    { id: 'workflows', label: 'Cross-App Workflows' },
                  ]}
                  active={automationSubTab}
                  onSelect={(id) => setAutomationSubTab(id as 'desktop' | 'workflows')}
                />
                {automationSubTab === 'desktop' ? (
                  <div className="space-y-6">
                    <div className="border-b border-white/[0.068] pb-5">
                      <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
                        Desktop Operator
                      </p>
                      <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
                        PC &amp; Automation
                      </h2>
                      <p className="mt-1.5 text-[13px] text-[#8B8B96]">
                        Policy-gated system permissions, file access controls, automation audit chain, and kill switch.
                      </p>
                    </div>
                    <PcControlPanel />
                  </div>
                ) : (
                  <WorkflowsPanel />
                )}
              </div>
            )}
            {section === 'security' && (
              <div className="space-y-6">
                <div className="border-b border-white/[0.068] pb-5">
                  <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
                    Encrypted Credential Vault
                  </p>
                  <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
                    Security, Privacy &amp; Key Vault
                  </h2>
                  <p className="mt-1.5 text-[13px] text-[#8B8B96]">
                    Central AES-256-GCM vault for NVIDIA Direct, OpenRouter, ElevenLabs, Google/Meta, Messaging, Spotify, Productivity, and Windows PC Agent credentials.
                  </p>
                </div>
                <AiProvidersPanel />
                <ApiSecretsPanel onCredentialsChanged={onCredentialsChanged} />
                <SecuritySettingsSection onCredentialsChanged={onCredentialsChanged} />
              </div>
            )}
            {section === 'diagnostics' && (
              <PerformanceDiagnosticsView
                settings={settings}
                onUpdateSettings={handleWrappedUpdateSettings}
              />
            )}
            {section === 'about' && (
              <AboutVisionView
                settings={settings}
                onUpdateSettings={handleWrappedUpdateSettings}
                onResetAll={onResetAll}
                onOpenSetupWizard={onOpenSetupWizard}
              />
            )}
          </div>
        </main>
      </div>

      {/* Global Settings Search Modal (Ctrl+K / /) */}
      {searchOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/75 px-4 pt-[12vh]">
          <button
            type="button"
            aria-label="Close search"
            onClick={() => setSearchOpen(false)}
            className="absolute inset-0"
          />
          <div className="relative z-10 w-full max-w-xl overflow-hidden rounded-xl border border-white/[0.1] bg-[#0B0B0F] shadow-2xl">
            <div className="flex items-center gap-3 border-b border-white/[0.068] px-4 py-3">
              <Search className="h-4 w-4 text-[#8B8B96]" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search any setting, voice option, brain, or control…"
                className="flex-1 bg-transparent text-[13px] text-[#F2F2F5] placeholder-[#6E6E78] outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="rounded px-1.5 py-0.5 font-mono text-[10px] text-[#8B8B96] hover:bg-white/[0.06]"
              >
                ESC
              </button>
            </div>
            <div className="max-h-80 divide-y divide-white/[0.05] overflow-y-auto">
              {searchResults.length === 0 ? (
                <div className="px-4 py-8 text-center text-[13px] text-[#6E6E78]">
                  No settings match &ldquo;{searchQuery}&rdquo;.
                </div>
              ) : (
                searchResults.map((item) => {
                  const targetSec = SETTINGS_SECTIONS.find((s) => s.id === item.section);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.section, item.subTab)}
                      className="flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition hover:bg-white/[0.04]"
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[#F2F2F5]">{item.label}</div>
                        <div className="mt-0.5 truncate text-[12px] text-[#8B8B96]">
                          {item.description}
                        </div>
                      </div>
                      <span className="shrink-0 text-[11px] text-[#6E6E78]">
                        {targetSec?.shortLabel ?? item.section}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Quick Settings Slide-Over Drawer */}
      {quickOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <button
            type="button"
            aria-label="Close quick settings"
            onClick={() => setQuickOpen(false)}
            className="flex-1 bg-black/65"
          />
          <aside className="relative flex h-full w-full max-w-xs flex-col border-l border-white/[0.08] bg-[#0B0B0F] p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.068] pb-4">
              <div>
                <h3 className="text-[14px] font-semibold text-[#F2F2F5]">Quick Settings</h3>
                <p className="text-[11px] text-[#6E6E78]">Instant operational overrides</p>
              </div>
              <button
                type="button"
                onClick={() => setQuickOpen(false)}
                aria-label="Close"
                className="rounded-lg p-1 text-[#8B8B96] hover:text-[#F2F2F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 flex-1 space-y-3">
              <QuickToggle
                icon={micActive ? Mic : MicOff}
                label="Microphone"
                description={micActive ? 'Listening enabled' : 'Muted'}
                active={micActive}
                onClick={() => {
                  if (onToggleMasterMic) onToggleMasterMic();
                  else if (micActive) onDisableMic();
                }}
              />
              <QuickToggle
                icon={VolumeX}
                label="Silent Text Mode"
                description={quickSilentMode ? 'Spoken output muted' : 'Voice playback active'}
                active={quickSilentMode}
                onClick={() => void handleToggleQuickSilent()}
              />
              <QuickToggle
                icon={ShieldAlert}
                label="Private Mode"
                description={quickPrivateMode ? 'Memory saving paused' : 'Recording memories'}
                active={quickPrivateMode}
                onClick={() => void handleToggleQuickPrivate()}
              />
              <QuickToggle
                icon={Sparkles}
                label="Reduced Motion"
                description={settings.reducedMotion ? 'Minimal animation' : 'Full sphere motion'}
                active={settings.reducedMotion}
                onClick={() =>
                  handleWrappedUpdateSettings({ reducedMotion: !settings.reducedMotion })
                }
              />

              <div className="pt-4 border-t border-white/[0.068]">
                <button
                  type="button"
                  onClick={() => void handleEmergencyCameraKill()}
                  className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#DC2626]/50 bg-[#DC2626]/15 px-3.5 py-2.5 text-[12px] font-medium text-red-200 transition hover:bg-[#DC2626]/25"
                >
                  <CameraOff className="h-4 w-4" />
                  Emergency Stop (All)
                </button>
                {quickNotice && (
                  <p className="mt-2 text-[11px] text-amber-300">{quickNotice}</p>
                )}
              </div>
            </div>

            <div className="border-t border-white/[0.068] pt-4">
              <button
                type="button"
                onClick={() => {
                  setQuickOpen(false);
                  onOpenSetupWizard();
                }}
                className="w-full rounded-lg border border-white/[0.09] bg-[#101016] py-2 text-[12px] font-medium text-[#E4E4EA] transition hover:border-white/[0.18]"
              >
                Open Setup Wizard
              </button>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
};

const QuickToggle: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  description: string;
  active: boolean;
  onClick: () => void;
}> = ({ icon: Icon, label, description, active, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="flex w-full items-center justify-between gap-3 rounded-lg border border-white/[0.068] bg-[#101016] px-3.5 py-3 text-left transition hover:border-white/[0.14]"
  >
    <div className="flex items-center gap-3">
      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#EF4444]' : 'text-[#6E6E78]'}`} />
      <div>
        <div className="text-[12.5px] font-medium text-[#F2F2F5]">{label}</div>
        <div className="text-[11px] text-[#6E6E78]">{description}</div>
      </div>
    </div>
    <span
      className={`h-2 w-2 rounded-full ${active ? 'bg-[#DC2626]' : 'bg-white/[0.15]'}`}
    />
  </button>
);

const SubTabBar: React.FC<{
  items: Array<{ id: string; label: string }>;
  active: string;
  onSelect: (id: string) => void;
}> = ({ items, active, onSelect }) => (
  <div className="flex flex-wrap items-center gap-1 border-b border-white/[0.068] pb-3">
    {items.map((item) => (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelect(item.id)}
        className={`rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition ${
          active === item.id
            ? 'bg-[#DC2626]/14 text-[#F2F2F5]'
            : 'text-[#8B8B96] hover:bg-white/[0.04] hover:text-[#E4E4EA]'
        }`}
      >
        {item.label}
      </button>
    ))}
  </div>
);

