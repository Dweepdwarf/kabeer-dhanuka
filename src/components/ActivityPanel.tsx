import React, { useState } from 'react';
import { getEmotionProfile } from '../controllers/EmotionController';
import type { ActivityEvent } from '../types/jarvis';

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

export const ActivityPanel: React.FC<ActivityPanelProps> = ({
  events,
  onClearEvents,
}) => {
  const [filter, setFilter] = useState<'all' | ActivityEvent['kind']>('all');

  const visible =
    filter === 'all' ? events : events.filter((ev) => ev.kind === filter);

  return (
    <div className="h-full overflow-y-auto bg-[#050507] px-6 py-8 md:px-10">
      <div className="mx-auto max-w-[920px]">
        <header className="flex flex-col gap-4 border-b border-white/[0.06] pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-[24px] font-medium tracking-[-0.02em] text-[#F2F2F5]">
              Activity
            </h1>
            <p className="mt-1.5 text-[14px] text-[#8B8B96]">
              Quiet log of local interface events, expression transitions, and simulated flows.
            </p>
          </div>
          {events.length > 0 && (
            <button
              type="button"
              onClick={onClearEvents}
              className="self-start text-[12px] text-[#8B8B96] transition-colors hover:text-[#F2F2F5] whitespace-nowrap shrink-0"
            >
              Clear history
            </button>
          )}
        </header>

        <div className="mt-6 flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.05] bg-[#0B0B0F] p-1 w-fit">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              filter === 'all'
                ? 'bg-[#191922] text-[#F2F2F5]'
                : 'text-[#8B8B96] hover:text-[#F2F2F5]'
            }`}
          >
            All
          </button>
          {(
            ['interaction', 'emotion', 'state', 'voice', 'floating', 'settings', 'tool', 'project', 'agent', 'error'] as const
          ).map(
            (kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => setFilter(kind)}
                className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  filter === kind
                    ? 'bg-[#191922] text-[#F2F2F5]'
                    : 'text-[#8B8B96] hover:text-[#F2F2F5]'
                }`}
              >
                {KIND_LABELS[kind]}
              </button>
            ),
          )}
        </div>

        <div className="mt-6 divide-y divide-white/[0.06] border-t border-b border-white/[0.06]">
          {visible.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-[#5C5C66]">
              No activity recorded in this filter.
            </div>
          ) : (
            visible.map((ev) => {
              const emo = ev.emotion ? getEmotionProfile(ev.emotion) : null;
              return (
                <div
                  key={ev.id}
                  className="flex flex-col gap-1 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#5C5C66]">
                      <span>{KIND_LABELS[ev.kind]}</span>
                      {emo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{emo.label}</span>
                        </>
                      )}
                    </div>
                    <h3 className="mt-1 text-[14px] font-medium text-[#F2F2F5]">
                      {ev.title}
                    </h3>
                    <p className="mt-0.5 text-[13px] text-[#8B8B96]">{ev.detail}</p>
                  </div>
                  <span className="shrink-0 text-[12px] text-[#5C5C66] tabular-nums">
                    {ev.timestamp}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
