import React, { useState } from 'react';
import { Activity, BookOpen, BrainCircuit, CheckCircle2, Command, Cpu, Database, Eye, FolderOpen, Globe2, GraduationCap, Headphones, MessageSquare, Mic, Moon, Orbit, PlugZap, Search, Settings2, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import { getSphereStateProfile } from '../controllers/SphereStateController';
import type { MicPrivacyInfo } from '../services/voiceEngine';
import type { ConversationThread, EmotionKey, JarvisSettings, NavSection, PendingSensitiveMemory, SphereState, VoiceTransportMode } from '../types/jarvis';
import type { VisionSphereSignal } from '../types/vision';
import { AtomicSphere } from './sphere/AtomicSphere';
import { VoiceInterface } from './VoiceInterface';
import { ConversationDrawer } from './chat/ConversationDrawer';
import { MessageMarkdown } from './chat/MessageMarkdown';
import type { EducationWorkspaceTab } from '../types/education';

interface DashboardProps {
  emotion: EmotionKey; sphereState: SphereState; audioLevel: number; settings: JarvisSettings;
  lastAssistantReply: string | null; replyVisible?: boolean; isGenerating: boolean;
  chatError: string | null; chatErrorRetryable?: boolean; chatErrorCode?: string | null;
  voiceActive: boolean; micActive: boolean; wakeStandbyActive: boolean; conversationActive: boolean;
  micPrivacyInfo: MicPrivacyInfo; transportMode: VoiceTransportMode; voiceCaption: string;
  openRouterConfigured?: boolean | null; isOnline?: boolean; cameraActive?: boolean; cameraStateLabel?: string;
  visionSignal?: VisionSphereSignal; brainCue?: 'reasoning' | 'research' | 'creative' | 'vision' | 'collaboration' | null;
  liveTaskStatus?: { stage: string; brainName?: string; model?: string } | null;
  activeProviderInfo?: { provider: 'openrouter' | 'nvidia'; model: string; fallbackUsed?: boolean; failoverReason?: string | null } | null;
  threads: ConversationThread[]; activeThreadId: string; drawerOpen: boolean; pendingSensitive?: PendingSensitiveMemory[];
  onToggleDrawer: () => void; onCloseDrawer: () => void; onSelectThread: (id: string) => void;
  onCreateThread: () => void; onRenameThread: (id: string, title: string) => void; onDeleteThread: (id: string) => void;
  onImportThread: (thread: ConversationThread) => void; onRegenerateLast?: () => void; onRetryLastError?: () => void;
  onApprovePending?: (index: number) => Promise<void>; onDismissPending?: (index: number) => void;
  onCancelTask?: () => void; onSendMessage: (text: string) => void;
  onToggleConversationMic: () => void; onToggleWakeStandby: () => void; onToggleMasterMic: () => void;
  onInterruptSpeech: () => void; onEnterFloatingMode: () => void; onNavigate?: (section: NavSection) => void;
  onOpenHologram?: () => void; onOpenAr?: () => void;
  onOpenEducation?: (tab?: EducationWorkspaceTab, subjectId?: string | null) => void;
  onQuickStartTeach?: (prompt: string) => void;
}

const nav: Array<{ key: NavSection; label: string; icon: React.ElementType }> = [
  { key: 'home', label: 'Overview', icon: Command }, { key: 'chat', label: 'Conversations', icon: MessageSquare },
  { key: 'memory', label: 'Memory', icon: Database }, { key: 'automation', label: 'Automation', icon: Zap },
  { key: 'integrations', label: 'Integrations', icon: PlugZap }, { key: 'activity', label: 'Activity', icon: Activity },
  { key: 'settings', label: 'Settings', icon: Settings2 },
];

export const Dashboard: React.FC<DashboardProps> = (p) => {
  const [disintegration, setDisintegration] = useState(0);
  const profile = getSphereStateProfile(p.sphereState);
  const activeThread = p.threads.find(t => t.id === p.activeThreadId) ?? p.threads[0];
  const online = p.isOnline !== false;
  const status = !online ? 'Offline' : p.openRouterConfigured === false ? 'Setup required' : p.isGenerating ? 'Thinking' : 'Ready';
  const standby = !p.settings.masterMicEnabled ? 'Microphone off' : p.wakeStandbyActive ? 'Listening for wake word' : 'Standby disabled';
  const go = (key: NavSection) => p.onNavigate?.(key);
  const card = 'rounded-2xl border border-white/[0.085] bg-[#0b0b10]/80 shadow-[0_12px_40px_rgba(0,0,0,.22)] backdrop-blur-xl';
  const tiny = 'text-[10px] font-semibold uppercase tracking-[.18em] text-zinc-500';
  const quick = (label: string, prompt: string) => <button key={label} onClick={() => p.onSendMessage(prompt)} className="flex items-center gap-2 rounded-xl border border-white/[.07] bg-white/[.025] px-3 py-2.5 text-left text-[11px] text-zinc-300 transition hover:border-red-500/40 hover:bg-red-500/[.06]"><Zap className="h-3.5 w-3.5 text-red-400"/>{label}</button>;

  return <div className="relative flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#050507] text-zinc-100">
    <div className="pointer-events-none absolute inset-0" style={{background:'radial-gradient(ellipse 58% 52% at 52% 42%,rgba(124,58,237,.13),transparent 72%),radial-gradient(ellipse 40% 35% at 0% 100%,rgba(220,38,38,.10),transparent 70%)'}}/>
    <header className="relative z-20 flex h-[66px] shrink-0 items-center justify-between gap-3 border-b border-white/[.06] bg-black/25 px-5 md:px-7">
      <div className="flex min-w-0 items-center gap-3"><div className="grid h-9 w-9 place-items-center rounded-xl border border-red-500/30 bg-red-500/10"><Sparkles className="h-4 w-4 text-red-400"/></div><div><p className="text-sm font-semibold tracking-wide">Good evening</p><p className="text-[11px] text-zinc-500">Your VISION workspace is {status.toLowerCase()}.</p></div></div>
      <div className="flex items-center gap-2"><div className="hidden items-center gap-2 rounded-xl border border-white/[.07] bg-white/[.025] px-3 py-2 text-[11px] text-zinc-400 sm:flex"><span className={online?'h-1.5 w-1.5 rounded-full bg-emerald-400':'h-1.5 w-1.5 rounded-full bg-amber-400'}/>{status}</div><button onClick={()=>go('chat')} className="grid h-9 w-9 place-items-center rounded-xl border border-white/[.08] text-zinc-400 hover:text-white" aria-label="Search conversations"><Search className="h-4 w-4"/></button><button onClick={()=>go('settings')} className="grid h-9 w-9 place-items-center rounded-xl border border-white/[.08] text-zinc-400 hover:text-white" aria-label="Settings"><Settings2 className="h-4 w-4"/></button></div>
    </header>

    <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 md:p-6">
      <div className="grid min-h-[390px] gap-4 xl:grid-cols-[minmax(0,1fr)_290px]">
        <section className="relative min-h-[390px] overflow-hidden rounded-3xl border border-white/[.07] bg-[#07070b]/55">
          <div className="pointer-events-none absolute inset-0" style={{background:'radial-gradient(ellipse at 50% 55%,rgba(124,58,237,.11),transparent 60%)'}}/>
          <div className="absolute left-5 top-5 z-20"><p className={tiny}>VISION / SPATIAL CORE</p><h1 className="mt-2 text-2xl font-light tracking-[.22em]">THINK <span className="text-red-500">·</span> SEE <span className="text-red-500">·</span> ACT</h1><p className="mt-1 text-xs text-zinc-500">Your personal intelligence workspace</p></div>
          <div className="absolute inset-0"><AtomicSphere emotion={p.emotion} state={p.sphereState} sizeMultiplier={p.settings.sphereSize} animationSpeed={p.settings.animationSpeed} brightness={p.settings.sphereBrightness} sphereOpacity={p.settings.sphereOpacity} energyPulse={p.settings.sphereEnergyPulse} colorMode={p.settings.sphereColorMode} customPalette={p.settings.sphereCustomPalette} appearance={p.settings.sphereAppearance} performanceMode={p.settings.sphereAppearance?.performanceMode} particleQuality={p.settings.particleQuality} reducedMotion={p.settings.reducedMotion} mouseSensitivity={p.settings.mouseSensitivity} cursorFollow={p.settings.cursorFollowEnabled} audioLevel={p.audioLevel} disintegration={disintegration} interactive onDisintegrationChange={setDisintegration} onResetView={()=>setDisintegration(0)} brainCue={p.brainCue} variant="hero"/></div>
          <div className="absolute bottom-4 left-4 z-20 flex flex-wrap items-center gap-2"><span className="rounded-full border border-white/[.08] bg-black/45 px-3 py-1.5 text-[10px] text-zinc-400">{profile.label}</span><span className="rounded-full border border-white/[.08] bg-black/45 px-3 py-1.5 text-[10px] text-zinc-400">{standby}</span>{p.activeProviderInfo&&<span className="max-w-[220px] truncate rounded-full border border-violet-500/20 bg-black/45 px-3 py-1.5 text-[10px] text-violet-300">{p.activeProviderInfo.model}</span>}</div>
          {p.lastAssistantReply&&p.replyVisible&&!p.chatError&&!p.drawerOpen&&<div className="absolute bottom-16 right-5 z-20 hidden max-h-32 max-w-[300px] overflow-hidden rounded-xl border border-white/10 bg-black/70 p-3 text-xs text-zinc-200 backdrop-blur-lg lg:block"><MessageMarkdown content={p.lastAssistantReply} compact/></div>}
        </section>
        <aside className="grid content-start gap-3 sm:grid-cols-2 xl:grid-cols-1">
          <div className={card+' p-4'}><div className="flex items-center justify-between"><span className={tiny}>Assistant status</span><span className="flex items-center gap-1.5 text-[10px] text-emerald-400"><span className="h-1.5 w-1.5 rounded-full bg-emerald-400"/>{status}</span></div><div className="mt-4 flex items-center gap-3"><div className="grid h-10 w-10 place-items-center rounded-xl bg-violet-500/10 text-violet-300"><BrainCircuit className="h-5 w-5"/></div><div><p className="text-sm font-medium">{p.isGenerating?'Working on your request':'Ready when you are'}</p><p className="mt-1 text-[10px] text-zinc-500">{p.activeProviderInfo?.provider??'AI provider'} · {p.activeProviderInfo?.model??'Automatic routing'}</p></div></div>{p.liveTaskStatus&&<p className="mt-3 border-t border-white/[.06] pt-3 text-[11px] text-violet-300">{p.liveTaskStatus.stage}</p>}</div>
          <div className={card+' p-4'}><div className="flex items-center justify-between"><span className={tiny}>Your workspace</span><Database className="h-4 w-4 text-violet-400"/></div><p className="mt-3 text-2xl font-semibold tabular-nums">{p.threads.length}</p><p className="mt-1 text-[11px] text-zinc-500">Saved conversations on this device</p><button onClick={()=>go('memory')} className="mt-4 flex w-full items-center justify-between border-t border-white/[.06] pt-3 text-[11px] text-zinc-300 hover:text-red-300">Open memory & history <span>→</span></button></div>
          <div className={card+' p-4'}><div className="flex items-center justify-between"><span className={tiny}>Connected capabilities</span><Globe2 className="h-4 w-4 text-emerald-400"/></div><div className="mt-3 grid grid-cols-2 gap-2 text-[11px]"><span className="flex items-center gap-2 text-zinc-300"><MessageSquare className="h-3.5 w-3.5 text-violet-400"/>Chat</span><span className="flex items-center gap-2 text-zinc-300"><Headphones className="h-3.5 w-3.5 text-violet-400"/>Voice</span><span className="flex items-center gap-2 text-zinc-300"><BrainCircuit className="h-3.5 w-3.5 text-violet-400"/>AI brains</span><span className="flex items-center gap-2 text-zinc-300"><ShieldCheck className="h-3.5 w-3.5 text-violet-400"/>Safety</span></div><button onClick={()=>go('integrations')} className="mt-4 flex w-full items-center justify-between border-t border-white/[.06] pt-3 text-[11px] text-zinc-300 hover:text-red-300">Manage integrations <span>→</span></button></div>
        </aside>
      </div>

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[{title:'Conversations',desc:'Continue a thought or start fresh.',icon:MessageSquare,action:()=>go('chat'),accent:'text-violet-300'},{title:'Memory',desc:'Manage what VISION remembers.',icon:Database,action:()=>go('memory'),accent:'text-sky-300'},{title:'Automation',desc:'Run tools and desktop workflows.',icon:Cpu,action:()=>go('automation'),accent:'text-red-300'},{title:'Education',desc:'Learn, practise and track progress.',icon:GraduationCap,action:()=>p.onOpenEducation?.('dashboard'),accent:'text-emerald-300'}].map(item=><button key={item.title} onClick={item.action} className={card+' group flex items-center gap-3 p-4 text-left transition hover:-translate-y-0.5 hover:border-red-500/30'}><div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/[.06] bg-white/[.035]"><item.icon className={'h-5 w-5 '+item.accent}/></div><div className="min-w-0 flex-1"><p className="text-sm font-medium">{item.title}</p><p className="mt-1 text-[10px] text-zinc-500">{item.desc}</p></div><span className="text-zinc-600 transition group-hover:translate-x-1 group-hover:text-red-400">↗</span></button>)}
      </section>

      <section className="grid gap-4 lg:grid-cols-[1.2fr_.8fr]">
        <div className={card+' p-4'}><div className="mb-3 flex items-center justify-between"><div><p className={tiny}>Quick actions</p><h2 className="mt-1 text-sm font-semibold">What would you like to do?</h2></div><Sparkles className="h-4 w-4 text-red-400"/></div><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{quick('Research a topic','Research this topic and give me a concise, sourced summary.')}{quick('Explain something','Explain a topic clearly with examples and check my understanding.')}{quick('Plan my day','Help me organise my priorities and make a realistic plan for today.')}{quick('Summarise a file','Help me summarise the document I provide.')}{quick('Brainstorm ideas','Brainstorm creative and practical ideas with me.')}{quick('Check my system','Give me a system status overview using available tools.')}</div></div>
        <div className={card+' p-4'}><div className="flex items-center justify-between"><div><p className={tiny}>Recent conversation</p><h2 className="mt-1 text-sm font-semibold">Pick up where you left off</h2></div><button onClick={()=>go('chat')} className="text-[10px] text-red-300 hover:text-red-200">View all →</button></div>{activeThread?<button onClick={()=>go('chat')} className="mt-4 w-full rounded-xl border border-white/[.06] bg-white/[.025] p-3 text-left hover:border-violet-500/30"><p className="truncate text-xs font-medium text-zinc-200">{activeThread.title}</p><p className="mt-1 truncate text-[10px] text-zinc-500">{activeThread.preview}</p><p className="mt-3 text-[10px] text-violet-300">Continue conversation →</p></button>:<p className="mt-4 text-xs text-zinc-500">No conversations yet.</p>}</div>
      </section>
      {p.chatError&&<div role="alert" className="rounded-xl border border-red-500/25 bg-red-950/20 px-4 py-3 text-xs text-red-200">{p.chatError}{p.chatErrorRetryable&&<button onClick={p.onRetryLastError} className="ml-3 underline">Retry</button>}</div>}
    </div>

    <div className="relative z-20 shrink-0 border-t border-white/[.06] bg-[#07070a]/95 px-3 pb-3 pt-2 backdrop-blur-xl">
      <VoiceInterface sphereState={p.sphereState} audioLevel={p.audioLevel} isGenerating={p.isGenerating} voiceActive={p.voiceActive} micActive={p.micActive} wakeStandbyActive={p.wakeStandbyActive} conversationActive={p.conversationActive} masterMicEnabled={p.settings.masterMicEnabled} wakeWordEnabled={p.settings.wakeWordEnabled} micPrivacyInfo={p.micPrivacyInfo} transportMode={p.transportMode} voiceCaption={p.voiceCaption} preferredLanguage={p.settings.preferredLanguage} emotionalVoiceDelivery={p.settings.emotionalVoiceDelivery} onSendMessage={p.onSendMessage} onToggleConversationMic={p.onToggleConversationMic} onToggleWakeStandby={p.onToggleWakeStandby} onToggleMasterMic={p.onToggleMasterMic} onInterruptSpeech={p.onInterruptSpeech} onEnterFloatingMode={p.onEnterFloatingMode}/>
    </div>
    <ConversationDrawer open={p.drawerOpen} threads={p.threads} activeThreadId={activeThread?.id??p.activeThreadId} isGenerating={p.isGenerating} pendingSensitive={p.pendingSensitive??[]} onClose={p.onCloseDrawer} onSelectThread={p.onSelectThread} onCreateThread={p.onCreateThread} onRenameThread={p.onRenameThread} onDeleteThread={p.onDeleteThread} onImportThread={p.onImportThread} onSendMessage={p.onSendMessage} onStopGeneration={p.onCancelTask} onRegenerateLast={p.onRegenerateLast} onApprovePending={p.onApprovePending} onDismissPending={p.onDismissPending} onOpenEducation={p.onOpenEducation?()=>p.onOpenEducation?.('lessons'):undefined}/>
  </div>;
};
