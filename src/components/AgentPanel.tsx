import React, { useEffect, useState } from 'react';
import {
  AudioLines,
  BookOpen,
  Briefcase,
  CheckSquare,
  ChevronDown,
  Clapperboard,
  Code2,
  Database,
  Eye,
  Globe,
  GraduationCap,
  Mail,
  MessageSquare,
  Monitor,
  Palette,
  RefreshCw,
  Search,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  fetchMultiBrainOverview,
  type MultiBrainOverviewResponse,
} from '../services/multiBrainClient';
import type { AgentProfile } from '../types/jarvis';
import type { BrainId } from '../types/multiBrain';

interface AgentPanelProps {
  agents: AgentProfile[];
  onOpenModelSettings?: () => void;
}

const ICON_MAP: Record<AgentProfile['iconKey'], React.ComponentType<{ className?: string }>> = {
  sparkles: Sparkles,
  search: Search,
  book: BookOpen,
  mail: Mail,
  globe: Globe,
  check: CheckSquare,
  monitor: Monitor,
  eye: Eye,
  code: Code2,
  briefcase: Briefcase,
  database: Database,
  palette: Palette,
  graduation: GraduationCap,
};

const BRAIN_ICON_MAP: Record<BrainId, React.ComponentType<{ className?: string }>> = {
  reasoning: Sparkles,
  fast: Zap,
  research: Search,
  coding: Code2,
  vision: Eye,
  writing: BookOpen,
  planning: CheckSquare,
  creative: Clapperboard,
  audio: AudioLines,
  computer: Monitor,
  communication: MessageSquare,
  memory: Database,
  teaching: GraduationCap,
  business: Briefcase,
};

export const AgentPanel: React.FC<AgentPanelProps> = ({ agents, onOpenModelSettings }) => {
  const [expandedId, setExpandedId] = useState<string | null>('reasoning');
  const [overview, setOverview] = useState<MultiBrainOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchMultiBrainOverview(false);
      setOverview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="h-full overflow-y-auto bg-[#050507] px-6 py-8 md:px-10">
      <div className="mx-auto max-w-[1060px]">
        <header className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.06] pb-6">
          <div>
            <h1 className="text-[24px] font-medium tracking-[-0.02em] text-[#F2F2F5]">
              Specialist Brains
            </h1>
            <p className="mt-1.5 max-w-[70ch] text-[14px] text-[#8B8B96]">
              JARVIS operates as one unified assistant backed by 14 specialized brains autonomously assigned through your own OpenRouter account. Live, partial, and unconfigured integrations are labelled honestly.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onOpenModelSettings && (
              <button
                type="button"
                onClick={onOpenModelSettings}
                className="rounded-lg border border-white/[0.1] bg-[#14141C] px-3 py-2 text-[12px] text-[#F2F2F5] hover:border-white/[0.2]"
              >
                Model Intelligence
              </button>
            )}
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0B0B0F] px-3 py-2 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </header>

        {overview ? (
          <>
            <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
              {overview.brains.map((brain) => {
                const Icon = BRAIN_ICON_MAP[brain.id] ?? Sparkles;
                const expanded = expandedId === brain.id;
                const assignedModel =
                  overview.preferences.brainModels[brain.id] || `Auto (${overview.defaultModel})`;
                const statusLabel =
                  brain.status === 'live'
                    ? 'Live'
                    : brain.status === 'partial'
                      ? 'Partial'
                      : 'Needs provider / host';
                const statusClass =
                  brain.status === 'live'
                    ? 'text-emerald-300'
                    : brain.status === 'partial'
                      ? 'text-amber-300'
                      : 'text-[#8B8B96]';
                const recent = overview.switchHistory.filter((s) => s.brainId === brain.id).slice(0, 4);

                return (
                  <div
                    key={brain.id}
                    className="flex flex-col rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-5 transition-colors hover:border-white/[0.11]"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex items-start gap-3.5 min-w-0">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#14141B] text-[#C4B5FD]">
                          <Icon className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <h2 className="text-[15px] font-medium text-[#F2F2F5]">{brain.name}</h2>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px]">
                            <span className={statusClass}>{statusLabel}</span>
                            <span className="text-[#3C3C46]">·</span>
                            <span className="text-[#6B6B76] truncate">{brain.role}</span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setExpandedId(expanded ? null : brain.id)}
                        aria-expanded={expanded}
                        aria-label={`Toggle ${brain.name} details`}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[#8B8B96] transition-colors hover:bg-white/[0.06] hover:text-[#F2F2F5]"
                      >
                        <ChevronDown
                          className={`h-4 w-4 transition-transform duration-200 ${
                            expanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    </div>

                    <p className="mt-3 text-[13px] leading-relaxed text-[#8B8B96]">
                      {brain.description}
                    </p>

                    <div className="mt-3 text-[11.5px] text-[#6E6E7A] font-mono truncate">
                      Model: <span className="text-[#A1A1AA]">{assignedModel}</span>
                    </div>

                    {expanded && (
                      <div className="mt-4 border-t border-white/[0.06] pt-3.5 space-y-2.5 text-[12px]">
                        <p className="text-[#A1A1AA] leading-relaxed">{brain.availabilityNote}</p>
                        <div className="text-[#6E6E7A]">
                          Tools:{' '}
                          <span className="text-[#C4B5FD]">
                            {brain.toolIds.join(', ') || 'Core reasoning only'}
                          </span>
                        </div>
                        {recent.length > 0 && (
                          <div className="pt-2 space-y-1.5 border-t border-white/[0.05]">
                            <div className="text-[11px] font-medium text-[#5C5C66]">
                              Recent activity
                            </div>
                            {recent.map((r) => (
                              <div
                                key={r.id}
                                className="flex items-center justify-between gap-3 text-[11px]"
                              >
                                <span className="font-mono text-[#A1A1AA] truncate">{r.model}</span>
                                <span className={r.ok ? 'text-emerald-300' : 'text-red-300'}>
                                  {r.ok ? `${r.elapsedMs} ms` : r.errorCode || 'Failed'}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {overview.recentTraces.length > 0 && (
              <section className="mt-8 rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-5 space-y-3">
                <h2 className="text-[14px] font-medium text-[#F2F2F5]">
                  Recent Multi-Brain Collaborations
                </h2>
                <div className="divide-y divide-white/[0.05]">
                  {overview.recentTraces.slice(0, 6).map((tr) => (
                    <div key={tr.requestId} className="py-3 text-[12px] space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-[#F2F2F5]">
                          {tr.primaryBrainName}
                          {tr.involvedBrains.length > 1
                            ? ` + ${tr.involvedBrains.length - 1} specialist${tr.involvedBrains.length > 2 ? 's' : ''}`
                            : ''}
                        </span>
                        <span className="font-mono text-[11px] text-[#8B8B96] tabular-nums">
                          {tr.totalElapsedMs} ms
                        </span>
                      </div>
                      <div className="text-[11px] text-[#8B8B96] font-mono truncate">
                        {tr.selectedModel}
                      </div>
                      {tr.blockedNote && (
                        <div className="text-[11px] text-amber-200/90">{tr.blockedNote}</div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        ) : (
          <div className="mt-6 space-y-4">
            {error && (
              <p className="text-[12px] text-amber-200/90">
                Showing local specialist catalogue ({error}).
              </p>
            )}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {agents.map((agent) => {
                const Icon = ICON_MAP[agent.iconKey] ?? Sparkles;
                return (
                  <div
                    key={agent.id}
                    className="rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-5"
                  >
                    <div className="flex items-start gap-3.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#14141B] text-[#C4B5FD]">
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-[15px] font-medium text-[#F2F2F5]">{agent.name}</h2>
                        <div className="mt-0.5 text-[12px] text-[#6B6B76]">{agent.status}</div>
                      </div>
                    </div>
                    <p className="mt-3 text-[13px] leading-relaxed text-[#8B8B96]">
                      {agent.description}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
