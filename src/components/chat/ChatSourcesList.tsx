import React from 'react';
import { AlertTriangle, ExternalLink } from 'lucide-react';
import type { ChatSourceItem } from '../../types/jarvis';

interface ChatSourcesListProps {
  sources?: ChatSourceItem[];
  searchNotice?: string | null;
  compact?: boolean;
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function formatDateLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return null;
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export const ChatSourcesList: React.FC<ChatSourcesListProps> = ({
  sources,
  searchNotice,
  compact = false,
}) => {
  const safeSources = (sources ?? []).filter((s) => s && s.url && isSafeHttpUrl(s.url));
  if (safeSources.length === 0 && !searchNotice) return null;

  return (
    <div className={compact ? 'mt-2 space-y-1.5' : 'mt-2.5 space-y-2'}>
      {searchNotice && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-950/25 px-2.5 py-1.5 text-[11px] leading-snug text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span>{searchNotice}</span>
        </div>
      )}

      {safeSources.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#8E8A9E]">
            Sources ({safeSources.length})
          </div>
          <ul className={compact ? 'space-y-1' : 'grid gap-1.5 sm:grid-cols-2'}>
            {safeSources.map((src, idx) => {
              const dateLabel = formatDateLabel(src.publishedAt);
              const recencyLabel =
                src.recency === 'recent'
                  ? 'Recent'
                  : src.recency === 'older'
                    ? 'Older'
                    : null;
              return (
                <li key={`${src.url}-${idx}`}>
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`group flex flex-col gap-0.5 rounded-lg border border-white/[0.08] bg-white/[0.025] transition hover:border-violet-400/35 hover:bg-violet-500/[0.06] ${
                      compact ? 'px-2.5 py-1.5' : 'px-3 py-2'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`line-clamp-2 font-medium leading-snug text-[#ECE9F5] group-hover:text-violet-200 ${
                          compact ? 'text-[11px]' : 'text-[12px]'
                        }`}
                      >
                        {src.title}
                      </span>
                      <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-[#7E7A90] group-hover:text-violet-300" />
                    </div>

                    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-[#8E8A9E]">
                      <span className="truncate font-medium text-[#B9B3CC]">
                        {src.sourceEngine || src.domain}
                      </span>
                      {dateLabel && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{dateLabel}</span>
                        </>
                      )}
                      {recencyLabel && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className={
                              src.recency === 'recent'
                                ? 'font-medium text-emerald-400'
                                : 'text-[#8E8A9E]'
                            }
                          >
                            {recencyLabel}
                          </span>
                        </>
                      )}
                    </div>

                    {!compact && src.snippet && (
                      <p className="line-clamp-2 text-[11px] leading-snug text-[#9B97AD]">
                        {src.snippet}
                      </p>
                    )}
                  </a>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
};
