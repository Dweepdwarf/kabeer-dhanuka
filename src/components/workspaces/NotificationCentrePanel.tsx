import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Check,
  Moon,
  RefreshCw,
  Search,
  Trash2,
  Volume2,
} from 'lucide-react';
import { getWorkspaceAccessToken } from '../../lib/firebase';

export type UnifiedSource = 'all' | 'gmail' | 'whatsapp' | 'instagram' | 'calendar' | 'pc_agent' | 'system';

interface NotificationRecord {
  id: string;
  source?: Exclude<UnifiedSource, 'all'>;
  app?: string;
  title: string;
  body: string;
  priority: 'high' | 'normal' | 'low';
  atIso: string;
  read?: boolean;
  dismissed?: boolean;
}

interface NotificationPrefs {
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  enabledSources: Record<string, boolean>;
}

interface NotificationSummary {
  totalUnread: number;
  unreadBySource: Record<string, number>;
  spokenSummary: string;
}

const SOURCE_TABS: Array<{ key: UnifiedSource; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'gmail', label: 'Gmail' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'calendar', label: 'Calendar' },
  { key: 'pc_agent', label: 'PC Agent' },
  { key: 'system', label: 'System' },
];

interface NotificationCentrePanelProps {
  onSpeakText?: (text: string) => void;
}

export const NotificationCentrePanel: React.FC<NotificationCentrePanelProps> = ({
  onSpeakText,
}) => {
  const [source, setSource] = useState<UnifiedSource>('all');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [summary, setSummary] = useState<NotificationSummary | null>(null);
  const [quietHoursActive, setQuietHoursActive] = useState(false);
  const [prefs, setPrefs] = useState<NotificationPrefs>({
    quietHoursEnabled: false,
    quietHoursStart: '23:00',
    quietHoursEnd: '07:00',
    enabledSources: {
      gmail: true,
      whatsapp: true,
      instagram: true,
      calendar: true,
      pc_agent: true,
      system: true,
    },
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prefsOpen, setPrefsOpen] = useState(false);

  const googleConnected = Boolean(getWorkspaceAccessToken());

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (source !== 'all') params.set('source', source);
      if (query.trim()) params.set('q', query.trim());

      const [listRes, sumRes, prefRes] = await Promise.all([
        fetch(`/api/v2/notifications?${params.toString()}`),
        fetch(
          `/api/v2/notifications/summary?gmailConnected=${googleConnected ? '1' : '0'}&calendarConnected=${googleConnected ? '1' : '0'}&whatsappConnected=0&instagramConnected=0`,
        ),
        fetch('/api/v2/notifications/preferences'),
      ]);

      if (listRes.ok) {
        const data = await listRes.json();
        setItems(Array.isArray(data.items) ? data.items : []);
        setQuietHoursActive(Boolean(data.quietHoursActive));
      }
      if (sumRes.ok) {
        setSummary(await sumRes.json());
      }
      if (prefRes.ok) {
        const pData = await prefRes.json();
        if (pData?.preferences) setPrefs(pData.preferences);
      }
    } catch {
      setError('Unable to reach notification service.');
    } finally {
      setLoading(false);
    }
  }, [source, query, googleConnected]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const markRead = async (id: string) => {
    await fetch('/api/v2/notifications/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }).catch(() => {});
    void fetchAll();
  };

  const dismissOne = async (id?: string) => {
    await fetch('/api/v2/notifications/dismiss', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(id ? { id } : {}),
    }).catch(() => {});
    void fetchAll();
  };

  const savePrefs = async (patch: Partial<NotificationPrefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    await fetch('/api/v2/notifications/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    }).catch(() => {});
    void fetchAll();
  };

  const grouped = useMemo(() => {
    const buckets: Record<'high' | 'normal' | 'low', NotificationRecord[]> = {
      high: [],
      normal: [],
      low: [],
    };
    for (const item of items) {
      buckets[item.priority ?? 'normal'].push(item);
    }
    return buckets;
  }, [items]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#050508] text-[#F4F3F8]">
      <header className="border-b border-white/[0.08] bg-[#08070E] px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-[17px] font-semibold tracking-tight">
              <Bell className="h-4 w-4 text-violet-300" />
              Notification Centre
            </h1>
            <p className="mt-0.5 text-[12px] text-[#9B97AD]">
              {summary?.totalUnread ?? 0} unread · {grouped.high.length} high priority
              {quietHoursActive ? ' · Quiet Hours active' : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onSpeakText && summary?.spokenSummary && (
              <button
                type="button"
                onClick={() => onSpeakText(summary.spokenSummary)}
                className="flex h-8 items-center gap-1.5 rounded-lg bg-violet-600 px-3 text-[11px] font-medium text-white hover:bg-violet-500"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Speak Briefing
              </button>
            )}
            {items.length > 0 && (
              <button
                type="button"
                onClick={() => void dismissOne(undefined)}
                className="flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 text-[11px] font-medium text-[#D8D3E6] hover:bg-white/[0.07]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear All
              </button>
            )}
            <button
              type="button"
              onClick={() => setPrefsOpen((v) => !v)}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 text-[11px] font-medium text-[#D8D3E6] hover:bg-white/[0.07]"
            >
              <Moon className="h-3.5 w-3.5" />
              Preferences
            </button>
            <button
              type="button"
              onClick={() => void fetchAll()}
              disabled={loading}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-[#C8C3DA] hover:bg-white/[0.07]"
              title="Refresh"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Source filter tabs + Search */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1">
            {SOURCE_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setSource(t.key)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                  source === t.key
                    ? 'bg-violet-500/25 text-violet-200'
                    : 'text-[#9B97AD] hover:bg-white/[0.05] hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="flex h-8 items-center gap-2 rounded-lg border border-white/[0.08] bg-black/45 px-2.5">
            <Search className="h-3.5 w-3.5 text-[#7E7A90]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search alerts..."
              className="w-40 bg-transparent text-[12px] text-white placeholder:text-[#7E7A90] focus:outline-none"
            />
          </div>
        </div>

        {/* Quiet Hours & Per-Source Preferences Drawer */}
        {prefsOpen && (
          <div className="mt-3 rounded-xl border border-white/[0.08] bg-[#0C0B14] p-3.5 text-[12px]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-[#E4E0F0]">
                <input
                  type="checkbox"
                  checked={prefs.quietHoursEnabled}
                  onChange={(e) => void savePrefs({ quietHoursEnabled: e.target.checked })}
                  className="accent-violet-500"
                />
                Quiet Hours
              </label>
              <div className="flex items-center gap-2 text-[11px] text-[#A29DB5]">
                <span>Start</span>
                <input
                  type="time"
                  value={prefs.quietHoursStart}
                  onChange={(e) => void savePrefs({ quietHoursStart: e.target.value })}
                  className="rounded border border-white/[0.1] bg-black/40 px-1.5 py-0.5 text-white"
                />
                <span>End</span>
                <input
                  type="time"
                  value={prefs.quietHoursEnd}
                  onChange={(e) => void savePrefs({ quietHoursEnd: e.target.value })}
                  className="rounded border border-white/[0.1] bg-black/40 px-1.5 py-0.5 text-white"
                />
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-3">
              {SOURCE_TABS.filter((t) => t.key !== 'all').map((t) => (
                <label key={t.key} className="flex items-center gap-1.5 text-[11px] text-[#C8C3DA]">
                  <input
                    type="checkbox"
                    checked={prefs.enabledSources[t.key] !== false}
                    onChange={(e) =>
                      void savePrefs({
                        enabledSources: {
                          ...prefs.enabledSources,
                          [t.key]: e.target.checked,
                        },
                      })
                    }
                    className="accent-violet-500"
                  />
                  {t.label}
                </label>
              ))}
            </div>
          </div>
        )}
      </header>

      <div className="flex-1 overflow-y-auto p-5">
        <div className="mx-auto max-w-4xl space-y-5">
          {summary?.spokenSummary && (
            <div className="rounded-2xl border border-white/[0.08] bg-[#0B0A12] p-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#A78BFA]">
                Live Briefing Summary
              </p>
              <p className="mt-1.5 text-[13px] leading-relaxed text-[#E4E0F0]">
                {summary.spokenSummary}
              </p>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-red-400/25 bg-red-950/40 px-4 py-3 text-[12px] text-red-100">
              {error}
            </div>
          )}

          {items.length === 0 && !loading ? (
            <div className="rounded-2xl border border-white/[0.06] bg-[#0B0A12] p-8 text-center">
              <p className="text-[13px] font-medium text-[#D8D3E6]">No notifications logged</p>
              <p className="mt-1 text-[12px] text-[#8E8A9E]">
                Connect Gmail/Calendar in Settings or launch the Windows PC Agent to receive live
                alerts here. Disconnected sources are never fabricated.
              </p>
            </div>
          ) : (
            (['high', 'normal', 'low'] as const).map((level) => {
              const bucket = grouped[level];
              if (bucket.length === 0) return null;
              return (
                <section key={level} className="space-y-2">
                  <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#8E8A9E]">
                    {level === 'high' ? 'High Priority' : level === 'normal' ? 'Standard' : 'Low Priority'} ({bucket.length})
                  </h2>
                  <ul className="space-y-2">
                    {bucket.map((item) => (
                      <li
                        key={item.id}
                        className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#0B0A12] p-3.5"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13px] font-semibold text-white">{item.title}</span>
                            <span className="text-[10px] uppercase tracking-wider text-[#A78BFA]">
                              {item.source || item.app || 'system'}
                            </span>
                            {!item.read && (
                              <span className="text-[10px] font-medium text-violet-300">Unread</span>
                            )}
                          </div>
                          {item.body && (
                            <p className="mt-1 text-[12px] leading-relaxed text-[#B4AFC6]">
                              {item.body}
                            </p>
                          )}
                          <p className="mt-1 font-mono text-[10px] text-[#78748B]">
                            {new Date(item.atIso).toLocaleString()}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {!item.read && (
                            <button
                              type="button"
                              onClick={() => void markRead(item.id)}
                              title="Mark as read"
                              className="flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.08] text-[#C8C3DA] hover:bg-white/[0.08] hover:text-white"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void dismissOne(item.id)}
                            title="Dismiss"
                            className="flex h-7 w-7 items-center justify-center rounded-md border border-white/[0.08] text-[#9E99B2] hover:bg-white/[0.08] hover:text-white"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
