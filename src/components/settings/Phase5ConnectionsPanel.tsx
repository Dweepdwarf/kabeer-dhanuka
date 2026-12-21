import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  FolderOpen,
  Instagram,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Music2,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  UserSearch,
  Youtube,
} from 'lucide-react';
import {
  getCachedGoogleAccessToken,
  getGoogleAuthSnapshot,
  GOOGLE_SCOPE_CATALOG,
  requestIncrementalGoogleScope,
  revokeGoogleService,
  UNAVAILABLE_GOOGLE_APIS,
  type GoogleAuthSnapshot,
  type GoogleServiceScopeKey,
} from '../../lib/firebase';
import {
  buildDailyInboxDigest,
  createCalendarEventConfirmed,
  createGmailDraft,
  detectCalendarConflicts,
  learnToneFromSentMail,
  listCalendarEvents,
  listGoogleTasks,
  resolveGoogleContacts,
  searchDriveFiles,
  sendGmailConfirmed,
  type CalendarEventItem,
  type DriveFileSummary,
  type Phase5EmailItem,
  type ResolvedContact,
} from '../../services/phase5/googleClient';
import {
  draftReplyInLocalTone,
  type LocalToneProfile,
} from '../../services/phase5/untrustedContentGuard';
import {
  WorkspaceConfirmModal,
  type ConfirmDialogRequest,
} from '../WorkspaceConfirmModal';
import { hybridTtsStreamPlayer } from '../../services/voiceOrchestrator';

type SubTab = 'scopes' | 'gmail' | 'calendar' | 'drive' | 'spotify' | 'instagram' | 'messages';

function speakTextIfAvailable(text: string): void {
  const clean = text.trim();
  if (!clean) return;
  void hybridTtsStreamPlayer.speak(clean, {
    preferredEngine: 'elevenlabs',
    language: 'auto',
  });
}

export const Phase5ConnectionsPanel: React.FC = () => {
  const [subTab, setSubTab] = useState<SubTab>('scopes');
  const [authSnap, setAuthSnap] = useState<GoogleAuthSnapshot>(() => getGoogleAuthSnapshot());
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmReq, setConfirmReq] = useState<ConfirmDialogRequest | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Privacy egress banner (explicitly shows whether data stays local)
  const [privacyBadge, setPrivacyBadge] = useState('Local only — stays on device');
  const [egressApproved, setEgressApproved] = useState(false);

  // Gmail state
  const [emails, setEmails] = useState<Phase5EmailItem[]>([]);
  const [digestText, setDigestText] = useState<string>('');
  const [toneProfile, setToneProfile] = useState<LocalToneProfile | null>(null);
  const [replyTo, setReplyTo] = useState('');
  const [replySubject, setReplySubject] = useState('');
  const [replyIntent, setReplyIntent] = useState('');
  const [replyDraft, setReplyDraft] = useState('');

  // Calendar state
  const [events, setEvents] = useState<CalendarEventItem[]>([]);
  const [evTitle, setEvTitle] = useState('');
  const [evStart, setEvStart] = useState('');
  const [evEnd, setEvEnd] = useState('');
  const [conflictWarning, setConflictWarning] = useState<string | null>(null);

  // Drive / Contacts / Tasks / Maps / YouTube state
  const [driveFiles, setDriveFiles] = useState<DriveFileSummary[]>([]);
  const [contactQuery, setContactQuery] = useState('');
  const [contacts, setContacts] = useState<ResolvedContact[]>([]);
  const [tasks, setTasks] = useState<Array<{ id: string; title: string; status: string }>>([]);
  const [mapsOrigin, setMapsOrigin] = useState('');
  const [mapsDest, setMapsDest] = useState('');
  const [mapsResult, setMapsResult] = useState<string | null>(null);
  const [ytQuery, setYtQuery] = useState('');
  const [ytResults, setYtResults] = useState<Array<{ videoId: string; title: string; channelTitle: string; url: string }>>([]);

  // Spotify Web API state
  const [spotifyStatus, setSpotifyStatus] = useState<{ configured: boolean; connected: boolean; needsOAuth?: boolean; account?: { displayName?: string; product?: string; country?: string } | null; playback?: { isPlaying: boolean; trackName: string; artists: string; deviceName?: string | null; volumePct?: number | null } | null }>({ configured: false, connected: false });
  const [spotifyQuery, setSpotifyQuery] = useState('');
  const [spotifyTracks, setSpotifyTracks] = useState<Array<{ id: string; name: string; uri: string; artists: string; album: string }>>([]);
  const [spotifyPlaylists, setSpotifyPlaylists] = useState<Array<{ id: string; name: string; uri: string; trackCount: number }>>([]);

  // Instagram 3P OAuth state (per oauth-integration skill)
  const [igStatus, setIgStatus] = useState<{ connected: boolean; igUsername?: string | null; pageName?: string | null; webhookMode?: string }>({ connected: false });
  const [igOverview, setIgOverview] = useState<{ summary?: { summaryText: string; spokenSummary: string }; dms?: Array<{ id: string; senderName: string; latestMessage: string; injectionScan: { flagged: boolean; riskLevel: string } }>; media?: Array<{ id: string; caption: string; mediaType: string; likeCount?: number; commentsCount?: number }> } | null>(null);
  const [igCaptionTopic, setIgCaptionTopic] = useState('');
  const [igPostUrl, setIgPostUrl] = useState('');
  const [igCaptionDraft, setIgCaptionDraft] = useState('');
  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);

  // Messaging state
  const [msgStatus, setMsgStatus] = useState<Record<string, { configured: boolean; mode: string }>>({});
  const [msgChannel, setMsgChannel] = useState<'telegram' | 'discord' | 'whatsapp_business' | 'assisted_personal'>('telegram');
  const [msgTarget, setMsgTarget] = useState('');
  const [msgText, setMsgText] = useState('');
  const [msgInbox, setMsgInbox] = useState<Array<{ id: string; sender: string; text: string; chatId: string }>>([]);

  const refreshAuthSnap = useCallback(() => {
    setAuthSnap(getGoogleAuthSnapshot());
  }, []);

  const loadMetaStatus = useCallback(async () => {
    try {
      const [igRes, msgRes] = await Promise.all([
        fetch('/api/auth/meta/status', { credentials: 'include' }),
        fetch('/api/phase5/messages/status'),
      ]);
      if (igRes.ok) {
        const data = (await igRes.json()) as { connected: boolean; igUsername?: string | null; pageName?: string | null; webhookMode?: string };
        setIgStatus(data);
      }
      if (msgRes.ok) {
        const data = (await msgRes.json()) as { channels?: Record<string, { configured: boolean; mode: string }> };
        setMsgStatus(data.channels ?? {});
      }
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    void loadMetaStatus();
  }, [loadMetaStatus]);

  // Strict same-origin postMessage listener for Meta Instagram OAuth popup
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        if (pollRef.current !== null) window.clearInterval(pollRef.current);
        popupRef.current = null;
        setBusy(null);
        setNotice({ ok: true, text: 'Instagram Business account connected via official Meta Graph API.' });
        void loadMetaStatus();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        if (pollRef.current !== null) window.clearInterval(pollRef.current);
        popupRef.current = null;
        setBusy(null);
        setNotice({ ok: false, text: String(event.data.error || 'Instagram authentication failed.') });
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
    };
  }, [loadMetaStatus]);

  const ensureScope = async (key: GoogleServiceScopeKey): Promise<string> => {
    const existing = getCachedGoogleAccessToken();
    if (existing && getGoogleAuthSnapshot().grantedServiceKeys.includes(key)) {
      return existing;
    }
    const res = await requestIncrementalGoogleScope(key);
    refreshAuthSnap();
    return res.accessToken;
  };

  const handleRequestScope = async (key: GoogleServiceScopeKey) => {
    setBusy(`scope:${key}`);
    setNotice(null);
    try {
      await requestIncrementalGoogleScope(key);
      refreshAuthSnap();
      setNotice({ ok: true, text: `Permission granted for ${key.replace('_', ' ')}.` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Authorization cancelled or failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleRevoke = async (key: GoogleServiceScopeKey | 'all') => {
    setBusy(`revoke:${key}`);
    setNotice(null);
    try {
      await revokeGoogleService(key);
      refreshAuthSnap();
      setEmails([]);
      setEvents([]);
      setDriveFiles([]);
      setNotice({
        ok: true,
        text: key === 'all'
          ? 'All Google tokens cleared and revoked.'
          : `Revoked ${key.replace('_', ' ')}. Next access will re-prompt only for needed permissions.`,
      });
    } finally {
      setBusy(null);
    }
  };

  // --- Gmail handlers ---
  const handleSummarizeUnread = async () => {
    setBusy('gmail:digest');
    setNotice(null);
    try {
      const token = await ensureScope('gmail_read');
      const digest = await buildDailyInboxDigest(token);
      setEmails(digest.emails);
      setDigestText(digest.summaryText);
      setPrivacyBadge(digest.privacyBadge);
      speakTextIfAvailable(digest.spokenSummary);
      setNotice({
        ok: true,
        text: `Summarized ${digest.emails.length} unread message(s) locally.${digest.flaggedCount > 0 ? ` ${digest.flaggedCount} prompt-injection attempt(s) flagged & ignored.` : ''}`,
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Unable to read Gmail.' });
    } finally {
      setBusy(null);
    }
  };

  const handleLearnTone = async () => {
    setBusy('gmail:tone');
    try {
      const token = await ensureScope('gmail_read');
      const profile = await learnToneFromSentMail(token);
      setToneProfile(profile);
      setNotice({
        ok: true,
        text: `Learned tone locally from ${profile.sampleCount} sent email(s): "${profile.preferredGreeting}" / "${profile.preferredSignOff}" (${profile.formality}).`,
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not analyze sent mail.' });
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateDraft = () => {
    if (!replyIntent.trim()) return;
    const text = draftReplyInLocalTone({
      recipientName: replyTo,
      intent: replyIntent,
      tone: toneProfile,
    });
    setReplyDraft(text);
    setPrivacyBadge('Local only — stays on device');
  };

  const handleSaveGmailDraft = async () => {
    if (!replyTo.trim() || !replyDraft.trim()) return;
    setBusy('gmail:save-draft');
    try {
      const token = await ensureScope('gmail_compose');
      const out = await createGmailDraft(token, {
        to: replyTo,
        subject: replySubject || 'Re:',
        body: replyDraft,
      });
      setNotice({ ok: true, text: `Saved to Gmail Drafts (id: ${out.id}). Nothing was sent.` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Draft save failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmSendGmail = () => {
    if (!replyTo.trim() || !replyDraft.trim()) {
      setNotice({ ok: false, text: 'Enter recipient and draft body first.' });
      return;
    }
    setConfirmReq({
      title: 'Confirm Sending Email',
      description: 'Review the full draft below. Nothing sends until you click Send Email.',
      details: [
        `To: ${replyTo}`,
        `Subject: ${replySubject || '(No subject)'}`,
        `Body: ${replyDraft.slice(0, 220)}`,
      ],
      confirmLabel: 'Send Email',
      onConfirm: async () => {
        const token = await ensureScope('gmail_send');
        await sendGmailConfirmed(token, {
          to: replyTo,
          subject: replySubject || '(No subject)',
          body: replyDraft,
          confirmed: true,
          previewShown: true,
        });
        setReplyDraft('');
        setReplyIntent('');
        setNotice({ ok: true, text: `Email sent to ${replyTo}.` });
      },
    });
  };

  // --- Calendar handlers ---
  const handleLoadCalendar = async () => {
    setBusy('cal:load');
    try {
      const token = await ensureScope('calendar_read');
      const items = await listCalendarEvents(token);
      setEvents(items);
      setNotice({ ok: true, text: `Loaded ${items.length} upcoming event(s).` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not load Calendar.' });
    } finally {
      setBusy(null);
    }
  };

  const handleCreateEvent = async () => {
    if (!evTitle.trim() || !evStart || !evEnd) {
      setNotice({ ok: false, text: 'Enter title, start, and end date/time.' });
      return;
    }
    setBusy('cal:check');
    try {
      const readToken = await ensureScope('calendar_read');
      const existing = await listCalendarEvents(readToken);
      setEvents(existing);
      const startIso = new Date(evStart).toISOString();
      const endIso = new Date(evEnd).toISOString();
      const check = detectCalendarConflicts(startIso, endIso, existing);
      setConflictWarning(check.spokenWarning);
      if (check.spokenWarning) {
        speakTextIfAvailable(check.spokenWarning);
      }

      setConfirmReq({
        title: check.hasConflict ? 'Calendar Conflict Detected' : 'Create Calendar Event',
        description: check.spokenWarning ?? 'Review the event details before creating it on your calendar.',
        destructive: check.hasConflict,
        details: [
          `Title: ${evTitle}`,
          `Start: ${new Date(startIso).toLocaleString()}`,
          `End: ${new Date(endIso).toLocaleString()}`,
          ...(check.hasConflict ? check.conflicts.map((c) => `Conflicts with: ${c.summary}`) : []),
        ],
        confirmLabel: check.hasConflict ? 'Schedule Anyway' : 'Create Event',
        onConfirm: async () => {
          const writeToken = await ensureScope('calendar_write');
          await createCalendarEventConfirmed(writeToken, {
            summary: evTitle,
            startIso,
            endIso,
            confirmed: true,
            previewShown: true,
          });
          setEvTitle('');
          setConflictWarning(null);
          setNotice({ ok: true, text: 'Calendar event created.' });
          const refreshed = await listCalendarEvents(writeToken);
          setEvents(refreshed);
        },
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Calendar check failed.' });
    } finally {
      setBusy(null);
    }
  };

  // --- Drive / Contacts / Tasks / Maps / YouTube ---
  const handleLoadDrive = async () => {
    setBusy('drive:load');
    try {
      const token = await ensureScope('drive_read');
      const files = await searchDriveFiles(token);
      setDriveFiles(files);
      setNotice({ ok: true, text: `Loaded ${files.length} Drive file(s).` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Drive lookup failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleResolveContact = async () => {
    setBusy('contacts:load');
    try {
      const token = await ensureScope('contacts');
      const found = await resolveGoogleContacts(token, contactQuery);
      setContacts(found);
      setNotice({ ok: true, text: `Found ${found.length} contact(s).` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Contacts lookup failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleLoadTasks = async () => {
    setBusy('tasks:load');
    try {
      const token = await ensureScope('tasks');
      const list = await listGoogleTasks(token);
      setTasks(list);
      setNotice({ ok: true, text: `Synced ${list.length} Google Task(s).` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Tasks lookup failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleMapsTravel = async () => {
    if (!mapsOrigin.trim() || !mapsDest.trim()) return;
    setBusy('maps:go');
    try {
      const res = await fetch('/api/phase5/maps/travel-time', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin: mapsOrigin, destination: mapsDest, mode: 'driving' }),
      });
      const json = (await res.json()) as { duration?: string; distance?: string; error?: string };
      if (!res.ok) throw new Error(json.error || 'Maps request failed.');
      setMapsResult(`${json.duration} (${json.distance})`);
    } catch (err) {
      setMapsResult(err instanceof Error ? err.message : 'Maps unavailable.');
    } finally {
      setBusy(null);
    }
  };

  const loadSpotifyStatus = async () => {
    const res = await fetch('/api/integrations/spotify/status', { credentials: 'include' });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Spotify status unavailable.');
    setSpotifyStatus(json);
  };

  const handleConnectSpotify = async () => {
    setBusy('spotify:connect');
    setNotice(null);
    try {
      const res = await fetch('/api/integrations/spotify/auth-url', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok || !json.authUrl) throw new Error(json.error || 'Add Spotify Client ID and Client Secret in Settings → API Keys & Secrets.');
      const popup = window.open(json.authUrl, 'vision_spotify_oauth', 'width=620,height=720');
      if (!popup) throw new Error('Allow popups to connect Spotify.');
      const started = Date.now();
      const timer = window.setInterval(async () => {
        if (!popup.closed && Date.now() - started < 180000) return;
        window.clearInterval(timer);
        try {
          await loadSpotifyStatus();
          setNotice({ ok: true, text: 'Spotify connection status refreshed.' });
        } catch (err) {
          setNotice({ ok: false, text: err instanceof Error ? err.message : 'Could not verify Spotify connection.' });
        } finally { setBusy(null); }
      }, 1200);
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Spotify connection failed.' });
      setBusy(null);
    }
  };

  const handleSpotifySearch = async () => {
    if (!spotifyQuery.trim()) return;
    setBusy('spotify:search');
    try {
      const res = await fetch(`/api/integrations/spotify/search?q=${encodeURIComponent(spotifyQuery)}`, { credentials: 'include' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Spotify search failed.');
      setSpotifyTracks(json.tracks ?? []);
      setSpotifyPlaylists(json.playlists ?? []);
      setNotice({ ok: true, text: `Found ${(json.tracks ?? []).length} tracks and ${(json.playlists ?? []).length} playlists.` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Spotify search failed.' });
    } finally { setBusy(null); }
  };

  const handleSpotifyAction = async (action: string, payload: Record<string, unknown> = {}) => {
    setBusy(`spotify:${action}`);
    try {
      const res = await fetch(`/api/integrations/spotify/player/${action}`, {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Spotify playback command failed. Premium and an active device may be required.');
      await loadSpotifyStatus();
      setNotice({ ok: true, text: `Spotify ${action} command sent.` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Spotify command failed.' });
    } finally { setBusy(null); }
  };

  const handleYoutubeSearch = async () => {
    if (!ytQuery.trim()) return;
    setBusy('yt:go');
    try {
      const res = await fetch(`/api/phase5/youtube/search?q=${encodeURIComponent(ytQuery)}`);
      const json = (await res.json()) as { videos?: Array<{ videoId: string; title: string; channelTitle: string; url: string }>; error?: string };
      if (!res.ok) throw new Error(json.error || 'YouTube search failed.');
      setYtResults(json.videos ?? []);
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'YouTube search failed.' });
    } finally {
      setBusy(null);
    }
  };

  // --- Instagram OAuth Popup ---
  const handleConnectInstagram = async () => {
    setBusy('ig:connect');
    setNotice(null);
    try {
      const res = await fetch('/api/auth/meta/url', { credentials: 'include' });
      const json = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !json.url) throw new Error(json.error || 'Configure META_APP_ID in Settings → API Keys & Secrets.');

      const popup = window.open(json.url, 'meta_oauth_popup', 'width=620,height=720');
      if (!popup) {
        setBusy(null);
        setNotice({ ok: false, text: 'Please allow popups to connect your Instagram Business account.' });
        return;
      }
      popupRef.current = popup;
      pollRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        if (pollRef.current !== null) window.clearInterval(pollRef.current);
        popupRef.current = null;
        setBusy(null);
        await loadMetaStatus();
      }, 600);
    } catch (err) {
      setBusy(null);
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Instagram connection error.' });
    }
  };

  const handleLoadIgOverview = async () => {
    setBusy('ig:load');
    try {
      const res = await fetch('/api/instagram/overview', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load Instagram.');
      setIgOverview(json);
      if (json.summary?.spokenSummary) speakTextIfAvailable(json.summary.spokenSummary);
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Instagram load failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleDraftIgCaption = async () => {
    const res = await fetch('/api/instagram/draft', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: igCaptionTopic }),
    });
    const json = (await res.json()) as { draft?: { caption: string; hashtags: string[] } };
    if (json.draft) {
      setIgCaptionDraft(`${json.draft.caption}\n\n${json.draft.hashtags.join(' ')}`);
    }
  };

  const handleConfirmPublishIg = () => {
    if (!igPostUrl.trim() || !igCaptionDraft.trim()) {
      setNotice({ ok: false, text: 'Provide a public HTTPS image URL and caption before previewing.' });
      return;
    }
    setConfirmReq({
      title: 'Preview & Publish Instagram Post',
      description: 'Official Meta Graph API publish preview. Nothing posts until you confirm.',
      details: [`Image URL: ${igPostUrl}`, `Caption: ${igCaptionDraft.slice(0, 220)}`],
      confirmLabel: 'Publish Post',
      onConfirm: async () => {
        const res = await fetch('/api/instagram/publish', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mediaType: 'IMAGE',
            imageUrl: igPostUrl,
            caption: igCaptionDraft,
            confirmed: true,
            previewShown: true,
          }),
        });
        const json = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(json.error || 'Publish failed.');
        setNotice({ ok: true, text: 'Instagram post published.' });
      },
    });
  };

  // --- Messaging handlers ---
  const handleReadMessages = async () => {
    if (msgChannel === 'telegram') {
      const res = await fetch('/api/phase5/messages/telegram');
      const json = (await res.json()) as { messages?: Array<{ id: string; sender: string; text: string; chatId: string }>; error?: string };
      if (!res.ok) {
        setNotice({ ok: false, text: json.error || 'Could not read Telegram.' });
        return;
      }
      setMsgInbox(json.messages ?? []);
    } else if (msgChannel === 'discord' && msgTarget.trim()) {
      const res = await fetch(`/api/phase5/messages/discord/${encodeURIComponent(msgTarget.trim())}`);
      const json = (await res.json()) as { messages?: Array<{ id: string; sender: string; text: string; chatId: string }>; error?: string };
      if (!res.ok) {
        setNotice({ ok: false, text: json.error || 'Could not read Discord.' });
        return;
      }
      setMsgInbox(json.messages ?? []);
    }
  };

  const handleConfirmSendMsg = () => {
    if (!msgTarget.trim() || !msgText.trim()) {
      setNotice({ ok: false, text: 'Enter target ID/number and message text.' });
      return;
    }
    setConfirmReq({
      title: `Confirm ${msgChannel.replace('_', ' ')} Message`,
      description: 'Review the message before sending.',
      details: [`Channel: ${msgChannel}`, `To: ${msgTarget}`, `Text: ${msgText}`],
      confirmLabel: msgChannel === 'assisted_personal' ? 'Prepare Handoff' : 'Send Message',
      onConfirm: async () => {
        const endpoint =
          msgChannel === 'telegram'
            ? '/api/phase5/messages/telegram/send'
            : msgChannel === 'discord'
              ? '/api/phase5/messages/discord/send'
              : msgChannel === 'whatsapp_business'
                ? '/api/phase5/messages/whatsapp/send'
                : '/api/phase5/messages/assisted-handoff';
        const payload =
          msgChannel === 'telegram'
            ? { chatId: msgTarget, text: msgText, confirmed: true, previewShown: true }
            : msgChannel === 'discord'
              ? { channelId: msgTarget, text: msgText, confirmed: true, previewShown: true }
              : msgChannel === 'whatsapp_business'
                ? { to: msgTarget, text: msgText, confirmed: true, previewShown: true }
                : { platform: 'whatsapp_personal', recipient: msgTarget, draftText: msgText, confirmed: true, previewShown: true };
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = (await res.json()) as { error?: string; handoff?: { notice: string } };
        if (!res.ok) throw new Error(json.error || 'Message action failed.');
        setMsgText('');
        setNotice({
          ok: true,
          text: json.handoff ? json.handoff.notice : `Sent via ${msgChannel}.`,
        });
      },
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <h2 className="text-[16px] font-medium text-[#F2F2F5]">Google, Instagram &amp; Messaging</h2>
          <p className="mt-1 max-w-[65ch] text-[12px] text-[#8B8B96]">
            Official APIs only with incremental Google scopes, prompt-injection defense, local-first privacy, and confirm-before-send everywhere.
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <Lock className="h-3.5 w-3.5 text-emerald-400" />
          <span className={egressApproved ? 'text-amber-300' : 'text-emerald-300'}>
            {egressApproved ? 'One-request hosted use allowed' : privacyBadge}
          </span>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1 border-b border-white/[0.06] pb-3">
        {(
          [
            { key: 'scopes', label: 'Scopes & Revoke', icon: ShieldCheck },
            { key: 'gmail', label: 'Gmail', icon: Mail },
            { key: 'calendar', label: 'Calendar', icon: Calendar },
            { key: 'drive', label: 'Drive & More', icon: FolderOpen },
            { key: 'spotify', label: 'Spotify', icon: Music2 },
            { key: 'instagram', label: 'Instagram', icon: Instagram },
            { key: 'messages', label: 'Messages', icon: MessageSquare },
          ] as Array<{ key: SubTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((t) => {
          const Icon = t.icon;
          const active = subTab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setSubTab(t.key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                active ? 'bg-[#171722] text-[#F2F2F5]' : 'text-[#8B8B96] hover:text-[#D4D4DC]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {notice && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-4 py-2.5 text-[12px] ${
            notice.ok
              ? 'border-emerald-500/25 bg-emerald-950/20 text-emerald-200'
              : 'border-red-500/25 bg-red-950/20 text-red-200'
          }`}
        >
          {notice.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* 1. SCOPES & REVOKE */}
      {subTab === 'scopes' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
            <div className="text-[12px] text-[#A1A1AA]">
              Google account:{' '}
              <span className="font-medium text-[#F2F2F5]">{authSnap.email ?? 'Not signed in yet'}</span>
              <span className="ml-2 text-[#6E6E78]">
                ({authSnap.grantedServiceKeys.length} active session permission{authSnap.grantedServiceKeys.length === 1 ? '' : 's'})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#A1A1AA]">
                <input
                  type="checkbox"
                  checked={egressApproved}
                  onChange={(e) => setEgressApproved(e.target.checked)}
                />
                Allow hosted AI for next private request
              </label>
              {authSnap.hasActiveToken && (
                <button
                  type="button"
                  onClick={() => void handleRevoke('all')}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-2.5 py-1 text-[11px] text-red-300 hover:bg-red-950/30"
                >
                  <LogOut className="h-3 w-3" /> Revoke All
                </button>
              )}
            </div>
          </div>

          <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-white/[0.02] px-4">
            {GOOGLE_SCOPE_CATALOG.map((item) => {
              const granted = authSnap.grantedServiceKeys.includes(item.key);
              return (
                <div key={item.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-medium text-[#F2F2F5]">{item.label}</span>
                      <span className="text-[10px] uppercase tracking-wider text-[#6E6E78]">{item.accessLevel}</span>
                      {granted && <span className="text-[11px] text-emerald-400">Granted</span>}
                    </div>
                    <p className="text-[11px] text-[#8B8B96]">{item.reason}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!granted ? (
                      <button
                        type="button"
                        disabled={busy === `scope:${item.key}`}
                        onClick={() => void handleRequestScope(item.key)}
                        className="rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-1 text-[11px] text-[#F2F2F5] hover:bg-white/[0.09] disabled:opacity-40"
                      >
                        {busy === `scope:${item.key}` ? 'Requesting…' : 'Grant'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy === `revoke:${item.key}`}
                        onClick={() => void handleRevoke(item.key)}
                        className="rounded-lg border border-red-500/25 px-3 py-1 text-[11px] text-red-300 hover:bg-red-950/30 disabled:opacity-40"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-white/[0.015] p-4 space-y-2">
            <div className="text-[12px] font-medium text-[#D4D4DC]">Unavailable Official Google APIs (No Scraping)</div>
            {UNAVAILABLE_GOOGLE_APIS.map((u) => (
              <p key={u.service} className="text-[11px] text-[#8B8B96]">
                <strong className="text-[#C4C4CE]">{u.service}:</strong> {u.reason}
              </p>
            ))}
          </div>
        </div>
      )}

      {/* 2. GMAIL */}
      {subTab === 'gmail' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy === 'gmail:digest'}
              onClick={() => void handleSummarizeUnread()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3.5 py-2 text-[12px] font-medium text-[#050507] hover:bg-white disabled:opacity-40"
            >
              {busy === 'gmail:digest' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
              Summarize Unread Mail (Local)
            </button>
            <button
              type="button"
              disabled={busy === 'gmail:tone'}
              onClick={() => void handleLearnTone()}
              className="rounded-lg border border-white/[0.12] bg-white/[0.04] px-3.5 py-2 text-[12px] text-[#F2F2F5] hover:bg-white/[0.08]"
            >
              Learn My Tone (Sent Mail, Local)
            </button>
          </div>

          {digestText && (
            <pre className="whitespace-pre-wrap rounded-xl border border-white/[0.08] bg-[#06060A] p-4 text-[12px] text-[#D4D4DC]">
              {digestText}
            </pre>
          )}

          {emails.length > 0 && (
            <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-white/[0.02] px-4">
              {emails.map((m) => (
                <div key={m.id} className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-[#F2F2F5]">{m.subject}</span>
                    {m.injectionScan.flagged && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                        <ShieldAlert className="h-3 w-3" /> Injection ignored ({m.injectionScan.riskLevel})
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#8B8B96]">{m.from}</div>
                  <p className="text-[12px] text-[#A1A1AA]">{m.snippet}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setReplyTo(m.from);
                      setReplySubject(m.subject.startsWith('Re:') ? m.subject : `Re: ${m.subject}`);
                    }}
                    className="text-[11px] text-[#C4B5FD] hover:text-white"
                  >
                    Draft reply
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
            <h3 className="text-[13px] font-medium text-[#F2F2F5]">Draft &amp; Confirm-Before-Send Reply</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                value={replyTo}
                onChange={(e) => setReplyTo(e.target.value)}
                placeholder="To (email)"
                className="rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
              />
              <input
                value={replySubject}
                onChange={(e) => setReplySubject(e.target.value)}
                placeholder="Subject"
                className="rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
              />
            </div>
            <div className="flex gap-2">
              <input
                value={replyIntent}
                onChange={(e) => setReplyIntent(e.target.value)}
                placeholder='Reply intent (e.g. "Yes, confirm Thursday")'
                className="flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
              />
              <button
                type="button"
                onClick={handleGenerateDraft}
                className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:bg-white/[0.08]"
              >
                Draft Locally
              </button>
            </div>
            <textarea
              rows={4}
              value={replyDraft}
              onChange={(e) => setReplyDraft(e.target.value)}
              placeholder="Draft preview appears here — nothing sends until you confirm."
              className="w-full rounded-lg border border-white/[0.1] bg-[#06060A] p-3 text-[12px] text-[#F2F2F5]"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void handleSaveGmailDraft()}
                className="rounded-lg border border-white/[0.12] px-3.5 py-1.5 text-[12px] text-[#F2F2F5]"
              >
                Save to Drafts
              </button>
              <button
                type="button"
                onClick={handleConfirmSendGmail}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3.5 py-1.5 text-[12px] font-medium text-[#050507]"
              >
                <Send className="h-3.5 w-3.5" /> Preview &amp; Send
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. CALENDAR */}
      {subTab === 'calendar' && (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => void handleLoadCalendar()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] px-3.5 py-2 text-[12px] text-[#F2F2F5]"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Load Upcoming Events
          </button>

          {conflictWarning && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-[12px] text-amber-200">
              {conflictWarning}
            </div>
          )}

          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
            <h3 className="text-[13px] font-medium text-[#F2F2F5]">Create Event (With Spoken Conflict Check)</h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                placeholder="Event title"
                className="rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
              />
              <input
                type="datetime-local"
                value={evStart}
                onChange={(e) => setEvStart(e.target.value)}
                className="rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
              />
              <input
                type="datetime-local"
                value={evEnd}
                onChange={(e) => setEvEnd(e.target.value)}
                className="rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleCreateEvent()}
              className="rounded-lg bg-[#F2F2F5] px-3.5 py-1.5 text-[12px] font-medium text-[#050507]"
            >
              Check Conflicts &amp; Preview
            </button>
          </div>

          {events.length > 0 && (
            <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-white/[0.02] px-4">
              {events.map((ev) => (
                <div key={ev.id} className="py-2.5 text-[12px]">
                  <div className="font-medium text-[#F2F2F5]">{ev.summary}</div>
                  <div className="text-[11px] text-[#8B8B96]">
                    {ev.startIso ? new Date(ev.startIso).toLocaleString() : ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 4. DRIVE / CONTACTS / TASKS / MAPS / YOUTUBE */}
      {subTab === 'drive' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleLoadDrive()}
              className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
            >
              List Drive Files
            </button>
            <button
              type="button"
              onClick={() => void handleLoadTasks()}
              className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
            >
              Sync Google Tasks
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-2">
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#F2F2F5]">
                <UserSearch className="h-4 w-4" /> Contacts Resolver
              </div>
              <div className="flex gap-2">
                <input
                  value={contactQuery}
                  onChange={(e) => setContactQuery(e.target.value)}
                  placeholder='Search name (e.g. "Rahul")'
                  className="flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
                />
                <button
                  type="button"
                  onClick={() => void handleResolveContact()}
                  className="rounded-lg bg-[#F2F2F5] px-3 py-1.5 text-[12px] text-[#050507]"
                >
                  Find
                </button>
              </div>
              {contacts.map((c) => (
                <div key={c.resourceName} className="text-[11px] text-[#A1A1AA]">
                  <span className="text-[#F2F2F5]">{c.name}</span> · {c.email || c.phone || 'no details'}
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-2">
              <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#F2F2F5]">
                <MapPin className="h-4 w-4" /> Maps Travel Time
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  value={mapsOrigin}
                  onChange={(e) => setMapsOrigin(e.target.value)}
                  placeholder="Origin"
                  className="flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
                />
                <input
                  value={mapsDest}
                  onChange={(e) => setMapsDest(e.target.value)}
                  placeholder="Destination"
                  className="flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
                />
                <button
                  type="button"
                  onClick={() => void handleMapsTravel()}
                  className="rounded-lg bg-[#F2F2F5] px-3 py-1.5 text-[12px] text-[#050507]"
                >
                  Check
                </button>
              </div>
              {mapsResult && <div className="text-[12px] text-emerald-300">{mapsResult}</div>}
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-2">
            <div className="flex items-center gap-1.5 text-[13px] font-medium text-[#F2F2F5]">
              <Youtube className="h-4 w-4" /> YouTube Search (Official Data API)
            </div>
            <div className="flex gap-2">
              <input
                value={ytQuery}
                onChange={(e) => setYtQuery(e.target.value)}
                placeholder="Search YouTube videos…"
                className="flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
              />
              <button
                type="button"
                onClick={() => void handleYoutubeSearch()}
                className="rounded-lg bg-[#F2F2F5] px-3 py-1.5 text-[12px] text-[#050507]"
              >
                Search
              </button>
            </div>
            {ytResults.map((v) => (
              <div key={v.videoId} className="text-[12px]">
                <a href={v.url} target="_blank" rel="noreferrer" className="text-[#C4B5FD] hover:underline">
                  {v.title}
                </a>{' '}
                <span className="text-[11px] text-[#6E6E78]">· {v.channelTitle}</span>
              </div>
            ))}
          </div>

          {driveFiles.length > 0 && (
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-1.5">
              <div className="text-[12px] font-medium text-[#F2F2F5]">Recent Drive Files</div>
              {driveFiles.map((f) => (
                <div key={f.id} className="text-[12px] text-[#A1A1AA]">{f.name}</div>
              ))}
            </div>
          )}

          {tasks.length > 0 && (
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-1.5">
              <div className="text-[12px] font-medium text-[#F2F2F5]">Google Tasks</div>
              {tasks.map((t) => (
                <div key={t.id} className="text-[12px] text-[#A1A1AA]">
                  [{t.status === 'completed' ? 'x' : ' '}] {t.title}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 5. SPOTIFY */}
      {subTab === 'spotify' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
                <Music2 className="h-4 w-4" /> Spotify Web API
              </div>
              <div className="mt-1 text-[11px] text-[#8B8B96]">
                {spotifyStatus.connected
                  ? `Connected as ${spotifyStatus.account?.displayName || 'Spotify user'} · ${spotifyStatus.account?.product || 'account'}`
                  : spotifyStatus.configured
                    ? 'App credentials saved. Connect your Spotify account to continue.'
                    : 'Add Spotify Client ID and Client Secret in Settings → API Keys & Secrets.'}
              </div>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => void loadSpotifyStatus().catch((e) => setNotice({ ok: false, text: e.message }))} className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-[12px] text-[#F2F2F5]">Refresh</button>
              {!spotifyStatus.connected && <button type="button" disabled={busy === 'spotify:connect'} onClick={() => void handleConnectSpotify()} className="rounded-lg bg-[#1DB954] px-3 py-1.5 text-[12px] font-medium text-black disabled:opacity-40">{busy === 'spotify:connect' ? 'Connecting…' : 'Connect Spotify'}</button>}
            </div>
          </div>

          {spotifyStatus.playback && (
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
              <div className="text-[11px] text-[#8B8B96]">NOW PLAYING · {spotifyStatus.playback.isPlaying ? 'PLAYING' : 'PAUSED'}</div>
              <div className="mt-1 text-[14px] font-medium text-[#F2F2F5]">{spotifyStatus.playback.trackName}</div>
              <div className="text-[12px] text-[#A1A1AA]">{spotifyStatus.playback.artists}</div>
              <div className="mt-1 text-[11px] text-[#6E6E78]">Device: {spotifyStatus.playback.deviceName || 'No active device'}</div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => void handleSpotifyAction('previous')} className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-[12px]">Previous</button>
                <button type="button" onClick={() => void handleSpotifyAction(spotifyStatus.playback?.isPlaying ? 'pause' : 'play')} className="rounded-lg bg-[#1DB954] px-3 py-1.5 text-[12px] font-medium text-black">{spotifyStatus.playback.isPlaying ? 'Pause' : 'Resume'}</button>
                <button type="button" onClick={() => void handleSpotifyAction('next')} className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-[12px]">Next</button>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
            <div className="text-[13px] font-medium text-[#F2F2F5]">Search music</div>
            <div className="flex gap-2">
              <input value={spotifyQuery} onChange={(e) => setSpotifyQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void handleSpotifySearch(); }} placeholder="Track, artist or playlist…" className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]" />
              <button type="button" disabled={!spotifyStatus.connected || busy === 'spotify:search'} onClick={() => void handleSpotifySearch()} className="rounded-lg bg-[#F2F2F5] px-3 py-1.5 text-[12px] text-[#050507] disabled:opacity-40">Search</button>
            </div>
            {!spotifyStatus.connected && <p className="text-[11px] text-amber-200">Connect Spotify before searching or controlling playback.</p>}
            {spotifyTracks.map((track) => (
              <div key={track.id} className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-2">
                <div className="min-w-0"><div className="truncate text-[12px] text-[#F2F2F5]">{track.name}</div><div className="truncate text-[11px] text-[#8B8B96]">{track.artists} · {track.album}</div></div>
                <button type="button" onClick={() => void handleSpotifyAction('play', { uri: track.uri })} className="shrink-0 rounded-lg border border-[#1DB954]/40 px-3 py-1 text-[11px] text-[#1DB954]">Play</button>
              </div>
            ))}
            {spotifyPlaylists.map((list) => (
              <div key={list.id} className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-2 text-[12px]"><span className="truncate text-[#A1A1AA]">{list.name} · {list.trackCount} tracks</span><button type="button" onClick={() => void handleSpotifyAction('play', { contextUri: list.uri })} className="rounded-lg border border-[#1DB954]/40 px-3 py-1 text-[11px] text-[#1DB954]">Play playlist</button></div>
            ))}
          </div>
          <p className="text-[10px] leading-relaxed text-[#6E6E78]">Playback control requires Spotify Premium and an active Spotify device. Spotify app access and API availability are subject to Spotify's developer policies and account eligibility.</p>
        </div>
      )}

      {/* 5. INSTAGRAM (Official Meta Graph API) */}
      {subTab === 'instagram' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4">
            <div className="text-[12px]">
              <div className="font-medium text-[#F2F2F5]">
                {igStatus.connected
                  ? `Connected${igStatus.igUsername ? `: @${igStatus.igUsername}` : ''}`
                  : 'Instagram Business / Creator (Official Meta Graph API)'}
              </div>
              <div className="text-[11px] text-[#8B8B96]">
                Requires a Business/Creator account linked to a Facebook Page. Polling mode is default (no webhook tunnel required).
              </div>
            </div>
            <div className="flex gap-2">
              {!igStatus.connected ? (
                <button
                  type="button"
                  disabled={busy === 'ig:connect'}
                  onClick={() => void handleConnectInstagram()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3.5 py-2 text-[12px] font-medium text-[#050507]"
                >
                  <Instagram className="h-3.5 w-3.5" /> Connect Instagram
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void handleLoadIgOverview()}
                    className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
                  >
                    Refresh Insights &amp; DMs
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch('/api/auth/meta/logout', { method: 'POST', credentials: 'include' });
                      setIgStatus({ connected: false });
                      setIgOverview(null);
                    }}
                    className="rounded-lg border border-red-500/25 px-3 py-1.5 text-[12px] text-red-300"
                  >
                    Disconnect
                  </button>
                </>
              )}
            </div>
          </div>

          {igOverview?.summary && (
            <pre className="whitespace-pre-wrap rounded-xl border border-white/[0.08] bg-[#06060A] p-4 text-[12px] text-[#D4D4DC]">
              {igOverview.summary.summaryText}
            </pre>
          )}

          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
            <h3 className="text-[13px] font-medium text-[#F2F2F5]">Draft &amp; Preview Post (ASK-Tier Confirm)</h3>
            <div className="flex gap-2">
              <input
                value={igCaptionTopic}
                onChange={(e) => setIgCaptionTopic(e.target.value)}
                placeholder="Topic for caption & hashtags"
                className="flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
              />
              <button
                type="button"
                onClick={() => void handleDraftIgCaption()}
                className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
              >
                Draft Locally
              </button>
            </div>
            <input
              value={igPostUrl}
              onChange={(e) => setIgPostUrl(e.target.value)}
              placeholder="Public HTTPS image URL (required by Meta Graph API)"
              className="w-full rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
            />
            <textarea
              rows={3}
              value={igCaptionDraft}
              onChange={(e) => setIgCaptionDraft(e.target.value)}
              placeholder="Caption preview…"
              className="w-full rounded-lg border border-white/[0.1] bg-[#06060A] p-3 text-[12px] text-[#F2F2F5]"
            />
            <button
              type="button"
              onClick={handleConfirmPublishIg}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3.5 py-1.5 text-[12px] font-medium text-[#050507]"
            >
              <Send className="h-3.5 w-3.5" /> Preview &amp; Publish
            </button>
          </div>
        </div>
      )}

      {/* 6. UNIFIED MESSAGES & ASSISTED PERSONAL MODE */}
      {subTab === 'messages' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            {(['telegram', 'discord', 'whatsapp_business', 'assisted_personal'] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setMsgChannel(ch)}
                className={`rounded-xl border p-3 text-left text-[12px] transition ${
                  msgChannel === ch
                    ? 'border-[var(--jarvis-accent)] bg-white/[0.05]'
                    : 'border-white/[0.07] bg-white/[0.02]'
                }`}
              >
                <div className="font-medium text-[#F2F2F5] capitalize">{ch.replace('_', ' ')}</div>
                <div className={`mt-0.5 text-[10px] ${msgStatus[ch]?.configured ? 'text-emerald-400' : 'text-[#6E6E78]'}`}>
                  {msgStatus[ch]?.configured ? 'Ready' : 'Key needed in API Secrets'}
                </div>
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              <input
                value={msgTarget}
                onChange={(e) => setMsgTarget(e.target.value)}
                placeholder={
                  msgChannel === 'whatsapp_business'
                    ? 'Recipient E.164 phone (e.g. +9198...)'
                    : msgChannel === 'discord'
                      ? 'Discord Channel ID'
                      : msgChannel === 'telegram'
                        ? 'Telegram Chat ID'
                        : 'Contact name / handle (assisted)'
                }
                className="flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
              />
              {(msgChannel === 'telegram' || msgChannel === 'discord') && (
                <button
                  type="button"
                  onClick={() => void handleReadMessages()}
                  className="rounded-lg border border-white/[0.12] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
                >
                  Read Inbox
                </button>
              )}
            </div>
            <textarea
              rows={3}
              value={msgText}
              onChange={(e) => setMsgText(e.target.value)}
              placeholder={
                msgChannel === 'assisted_personal'
                  ? 'Personal accounts have no official API: prepares a manual confirm-before-send handoff for your own logged-in session (no scraping, no passwords).'
                  : 'Message draft (previewed before send)…'
              }
              className="w-full rounded-lg border border-white/[0.1] bg-[#06060A] p-3 text-[12px] text-[#F2F2F5]"
            />
            <button
              type="button"
              onClick={handleConfirmSendMsg}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3.5 py-1.5 text-[12px] font-medium text-[#050507]"
            >
              <Send className="h-3.5 w-3.5" /> {msgChannel === 'assisted_personal' ? 'Preview Assisted Handoff' : 'Preview & Send'}
            </button>

            {msgInbox.length > 0 && (
              <div className="divide-y divide-white/[0.06] border-t border-white/[0.06] pt-2">
                {msgInbox.map((m) => (
                  <div key={m.id} className="py-2 text-[12px]">
                    <span className="font-medium text-[#F2F2F5]">{m.sender}</span>{' '}
                    <span className="text-[10px] text-[#6E6E78]">({m.chatId})</span>: {m.text}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <WorkspaceConfirmModal
        request={confirmReq}
        busy={confirmBusy}
        onCancel={() => {
          if (!confirmBusy) setConfirmReq(null);
        }}
        onConfirm={() => {
          if (!confirmReq) return;
          setConfirmBusy(true);
          Promise.resolve(confirmReq.onConfirm())
            .catch((err) => {
              setNotice({ ok: false, text: err instanceof Error ? err.message : 'Action failed.' });
            })
            .finally(() => {
              setConfirmBusy(false);
              setConfirmReq(null);
            });
        }}
      />
    </div>
  );
};
