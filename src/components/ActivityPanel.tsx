import React, { useMemo, useState } from 'react';
import { Brain, Search, Trash2, X } from 'lucide-react';
import { getEmotionProfile } from '../controllers/EmotionController';
import type { ActivityEvent } from '../types/jarvis';
import { CognitiveDashboard } from './cognitive/CognitiveDashboard';

interface ActivityPanelProps {
  events: ActivityEvent[];
  onClearEvents: () => void;
}

const KIND_LABELS: Record<ActivityEvent['kind'], string> = {
  interaction: 'Conversation',
  emotion: 'Expression',
  state: 'Sphere state',
  voice: 'Voice',
  floating: 'Floating mode',
  settings: 'Preferences',
  tool: 'Tools',
  project: 'Projects',
  agent: 'Agents',
  error: 'Errors',
};

const ALL_KINDS: Array<ActivityEvent['kind']> = [
  'interaction',
  'voice',
  'tool',
  'agent',
  'state',
  'emotion',
  'settings',
  'project',
  'floating',
  'error',
];

export const ActivityPanel: React.FC<ActivityPanelProps> = ({
  events,
  onClearEvents,
}) => {
  const [view, setView] = useState<'log' | 'cognitive'>('log');
  const [filter, setFilter] = useState<'all' | ActivityEvent['kind']>('all');
  const [query, setQuery] = useState('');

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((ev) => {
      if (filter !== 'all' && ev.kind !== filter) return false;
      if (!q) return true;
      return (
        ev.title.toLowerCase().includes(q) ||
        ev.detail.toLowerCase().includes(q) ||
        KIND_LABELS[ev.kind].toLowerCase().includes(q)
      );
    });
  }, [events, filter, query]);

  return (
    <div className="h-full overflow-y-auto bg-[#050507] px-6 py-8 md:px-10">
      <div className="mx-auto max-w-[1040px]">
        <header className="flex flex-col gap-4 border-b border-white/[0.06] pb-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-[#EF4444]/85">
              {view === 'cognitive' ? 'Internal Architecture' : 'Audit Log'}
            </p>
            <h1 className="mt-1.5 text-[24px] font-medium tracking-[-0.02em] text-[#F2F2F5]">
              {view === 'cognitive' ? 'Cognitive Dashboard' : 'Activity'}
            </h1>
            <p className="mt-1.5 text-[13.5px] text-[#8B8B96]">
              {view === 'cognitive'
                ? 'Live self-awareness, 3-lane emotion engine, attention, learning, and bounded self-improvement.'
                : 'Local record of conversations, voice sessions, sphere transitions, settings changes, tool calls, and errors.'}
            </p>
          </div>
          <div className="flex items-center gap-2 self-start">
            <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#0B0B0F] p-0.5">
              <button
                type="button"
                onClick={() => setView('log')}
                className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition ${
                  view === 'log' ? 'bg-[#DC2626]/20 text-[#F2F2F5]' : 'text-[#8B8B96] hover:text-[#F2F2F5]'
                }`}
              >
                Activity Log
              </button>
              <button
                type="button"
                onClick={() => setView('cognitive')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium transition ${
                  view === 'cognitive' ? 'bg-[#DC2626]/20 text-[#F2F2F5]' : 'text-[#8B8B96] hover:text-[#F2F2F5]'
                }`}
              >
                <Brain className="h-3.5 w-3.5" />
                Cognitive
              </button>
            </div>
            {view === 'log' && events.length > 0 && (
              <button
                type="button"
                onClick={onClearEvents}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0B0B0F] px-3 py-1.5 text-[12px] text-[#A1A1AA] transition hover:border-[#DC2626]/45 hover:text-[#F2F2F5] whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear log
              </button>
            )}
          </div>
        </header>

        {view === 'cognitive' ? (
          <div className="mt-6">
            <CognitiveDashboard />
          </div>
        ) : (
        <>
        {/* Search + Filter Controls */}
        <div className="mt-6 flex flex-col gap-3">
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E6E7A]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search activity events…"
              aria-label="Search activity events"
              className="w-full rounded-lg border border-white/[0.08] bg-[#0A0A0E] py-2 pl-9 pr-8 text-[13px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none transition focus:border-[#DC2626]/55"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6E6E7A] hover:text-[#F2F2F5]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition whitespace-nowrap shrink-0 ${
                filter === 'all'
                  ? 'border-[#DC2626]/45 bg-[#DC2626]/12 text-[#F2F2F5]'
                  : 'border-white/[0.06] bg-transparent text-[#8B8B96] hover:border-white/[0.14] hover:text-[#F2F2F5]'
              }`}
            >
              All ({events.length})
            </button>
            {ALL_KINDS.map((kind) => {
              const count = events.filter((ev) => ev.kind === kind).length;
              return (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setFilter(kind)}
                  className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition whitespace-nowrap shrink-0 ${
                    filter === kind
                      ? 'border-[#DC2626]/45 bg-[#DC2626]/12 text-[#F2F2F5]'
                      : 'border-white/[0.06] bg-transparent text-[#8B8B96] hover:border-white/[0.14] hover:text-[#F2F2F5]'
                  }`}
                >
                  {KIND_LABELS[kind]}
                  {count > 0 ? ` (${count})` : ''}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-6 divide-y divide-white/[0.06] border-t border-b border-white/[0.06]">
          {visible.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-[#5C5C66]">
              {events.length === 0
                ? 'No activity recorded yet in this session.'
                : 'No events match your current filter or search.'}
            </div>
          ) : (
            visible.map((ev) => {
              const emo = ev.emotion ? getEmotionProfile(ev.emotion) : null;
              return (
                <div
                  key={ev.id}
                  className="flex flex-col gap-1 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#6E6E7A]">
                      <span className={ev.kind === 'error' ? 'text-red-400' : 'text-[#9A9AA6]'}>
                        {KIND_LABELS[ev.kind]}
                      </span>
                      {emo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{emo.label}</span>
                        </>
                      )}
                    </div>
                    <h3 className="mt-1 text-[13.5px] font-medium text-[#F2F2F5]">
                      {ev.title}
                    </h3>
                    <p className="mt-0.5 text-[12.5px] leading-relaxed text-[#8B8B96]">
                      {ev.detail}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-[11.5px] text-[#5C5C66] tabular-nums">
                    {ev.timestamp}
                  </span>
                </div>
              );
            })
          )}
        </div>
        </>
        )}
      </div>
    </div>
  );
};

