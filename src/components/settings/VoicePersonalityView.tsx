import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Heart,
  KeyRound,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import {
  fetchElevenLabsVoices,
  previewElevenLabsVoice,
  removeElevenLabsKey,
  saveElevenLabsKey,
  testElevenLabsConnection,
  type ElevenLabsVoiceOption,
} from '../../services/aiClient';
import { DEFAULT_SLEEP_COMMANDS } from '../../services/voiceEngine';
import type { JarvisSettings } from '../../types/jarvis';
import type {
  ConversationModeId,
  PersistentVoiceSettings,
  PersonalityResponseStyle,
  VoicePhase2Language,
} from '../../services/voice/voiceSettingsStore';

export type VoiceSubTab = 'library' | 'studio' | 'tuning' | 'conversation' | 'personality';

interface VoicePersonalityViewProps {
  initialSubTab?: string;
  settings?: JarvisSettings;
  onUpdateSettings?: (patch: Partial<JarvisSettings>) => void;
  onCredentialsChanged?: () => void;
  onOpenSecurity: () => void;
  onSaveStateChange?: (state: 'idle' | 'saving' | 'saved' | 'error') => void;
}

const SUB_TABS: Array<{ id: VoiceSubTab; label: string }> = [
  { id: 'library', label: 'Voice Library' },
  { id: 'studio', label: 'Preview Studio' },
  { id: 'tuning', label: 'Voice & Language' },
  { id: 'conversation', label: 'Conversation & Mic' },
  { id: 'personality', label: 'Personality' },
];

const LANGUAGE_OPTIONS: Array<{ value: VoicePhase2Language; label: string; note?: string }> = [
  { value: 'auto', label: 'Auto-detect', note: 'Matches script & spoken language' },
  { value: 'en-GB', label: 'English (UK)' },
  { value: 'en-IN', label: 'English (India)' },
  { value: 'hi-IN', label: 'Hindi (हिन्दी)' },
  { value: 'ur-PK', label: 'Urdu (اردو)', note: 'Uses eleven_v3 multilingual model' },
  { value: 'as-IN', label: 'Assamese (অসমীয়া)', note: 'Uses eleven_v3 multilingual model' },
];

const RESPONSE_STYLES: Array<{ id: PersonalityResponseStyle; label: string; desc: string }> = [
  { id: 'balanced', label: 'Balanced', desc: 'Adaptable, clear, and calm' },
  { id: 'analytical', label: 'Analytical', desc: 'Structured reasoning and precision' },
  { id: 'friendly', label: 'Friendly', desc: 'Warm, approachable, conversational' },
  { id: 'direct', label: 'Direct', desc: 'Brief, decisive, zero filler' },
  { id: 'creative', label: 'Creative', desc: 'Imaginative, expressive, exploratory' },
];

const CONVERSATION_MODES: Array<{ id: ConversationModeId; label: string; desc: string }> = [
  { id: 'push-to-talk', label: 'Push to Talk', desc: 'Hold hotkey or press button to speak' },
  { id: 'wake-word', label: 'Wake Word', desc: 'Standby listening for trigger phrase' },
  { id: 'continuous', label: 'Continuous', desc: 'Hands-free multi-turn conversation' },
];

function isVoiceSubTab(v?: string): v is VoiceSubTab {
  return v === 'library' || v === 'studio' || v === 'tuning' || v === 'conversation' || v === 'personality';
}

const DEFAULT_WAKE_PHRASES = ['vision', 'hey vision', 'jarvis', 'hey jarvis'];

export const VoicePersonalityView: React.FC<VoicePersonalityViewProps> = ({
  initialSubTab,
  settings,
  onUpdateSettings,
  onCredentialsChanged,
  onOpenSecurity: _onOpenSecurity,
  onSaveStateChange,
}) => {
  const [subTab, setSubTab] = useState<VoiceSubTab>(() =>
    isVoiceSubTab(initialSubTab) ? initialSubTab : 'library',
  );

  useEffect(() => {
    if (isVoiceSubTab(initialSubTab)) setSubTab(initialSubTab);
  }, [initialSubTab]);

  // Persistent voice settings from SQLite
  const [vs, setVs] = useState<PersistentVoiceSettings | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // ElevenLabs key state & authentic voice library
  const [elConfigured, setElConfigured] = useState<boolean | null>(null);
  const [elMaskedHint, setElMaskedHint] = useState<string | null>(null);
  const [elKeyPanelOpen, setElKeyPanelOpen] = useState(false);
  const [elKeyDraft, setElKeyDraft] = useState('');
  const [elKeyVisible, setElKeyVisible] = useState(false);
  const [elKeyBusy, setElKeyBusy] = useState(false);
  const [elSubInfo, setElSubInfo] = useState<string | null>(null);
  const [voices, setVoices] = useState<ElevenLabsVoiceOption[]>([]);
  const [voicesLoading, setVoicesLoading] = useState(false);
  const [voicesError, setVoicesError] = useState<string | null>(null);

  // Wake-up & Sleep phrase draft inputs
  const [wakeDraft, setWakeDraft] = useState('');
  const [sleepDraft, setSleepDraft] = useState('');

  // Library filters
  const [libFilter, setLibFilter] = useState<'all' | 'mine' | 'favorites' | 'recent'>('all');
  const [libSearch, setLibSearch] = useState('');
  const [libLang, setLibLang] = useState('');
  const [libSort, setLibSort] = useState<'name' | 'category' | 'recent'>('name');

  // Audio playback state shared by Library + Preview Studio + Comparison
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [generatingVoiceId, setGeneratingVoiceId] = useState<string | null>(null);
  const [audioProgress, setAudioProgress] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);

  // Preview Studio state
  const [sampleText, setSampleText] = useState(
    'Systems online. All neural modules are operating within nominal parameters. How can I help you today?',
  );
  const [studioMeta, setStudioMeta] = useState<{
    cached: boolean;
    modelId: string;
    ttfbMs: number;
    voiceId: string;
    detectedLang: string;
  } | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareRunning, setCompareRunning] = useState(false);
  const [dspOpen, setDspOpen] = useState(false);

  // Mic & Audio Devices state
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [micTesting, setMicTesting] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micRafRef = useRef<number | null>(null);

  const stopAudio = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current.src = '';
    }
    setPlayingVoiceId(null);
    setGeneratingVoiceId(null);
    setIsPaused(false);
    setAudioProgress(0);
    setAudioDuration(0);
    setCompareRunning(false);
  }, []);

  const stopMicTest = useCallback(() => {
    if (micRafRef.current !== null) {
      cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    void micCtxRef.current?.close().catch(() => {});
    micCtxRef.current = null;
    setMicTesting(false);
    setMicLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      stopAudio();
      stopMicTest();
      objectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      objectUrlsRef.current = [];
    };
  }, [stopAudio, stopMicTest]);

  const loadVoices = useCallback(async () => {
    setVoicesLoading(true);
    setVoicesError(null);
    try {
      const res = await fetchElevenLabsVoices();
      setVoices(res.voices || []);
      setElConfigured(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load ElevenLabs voices.';
      setVoicesError(msg);
      if (/not configured|MISSING_API_KEY/i.test(msg)) {
        setElConfigured(false);
      }
      setVoices([]);
    } finally {
      setVoicesLoading(false);
    }
  }, []);

  const loadAll = useCallback(async () => {
    setLoadingSettings(true);
    try {
      const [settingsRes, credRes] = await Promise.all([
        fetch('/api/v2/voice/settings').catch(() => null),
        fetch('/api/credentials').catch(() => null),
      ]);
      if (settingsRes?.ok) {
        const j = await settingsRes.json().catch(() => null);
        if (j?.settings) {
          setVs(j.settings);
          setCompareIds((prev) =>
            prev.length > 0 ? prev : [j.settings.elevenLabsVoiceId].filter(Boolean),
          );
        }
      }
      let configured = false;
      let hint: string | null = null;
      if (credRes?.ok) {
        const j = await credRes.json().catch(() => null);
        configured = Boolean(j?.providers?.elevenlabs?.configured);
        hint =
          typeof j?.providers?.elevenlabs?.maskedKey === 'string'
            ? j.providers.elevenlabs.maskedKey
            : null;
      }
      setElConfigured(configured);
      setElMaskedHint(hint);
      if (!configured) {
        setElKeyPanelOpen(true);
      }
      if (configured) {
        await loadVoices();
      }
    } finally {
      setLoadingSettings(false);
    }
  }, [loadVoices]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Enumerate microphones when opening conversation tab
  useEffect(() => {
    if (subTab !== 'conversation') return;
    if (!navigator.mediaDevices?.enumerateDevices) return;
    navigator.mediaDevices
      .enumerateDevices()
      .then((list) => setMics(list.filter((d) => d.kind === 'audioinput')))
      .catch(() => {});
  }, [subTab]);

  // Persist helper (saves to SQLite /api/v2/voice/settings)
  const saveTimerRef = useRef<number | null>(null);
  const persistPatch = useCallback(
    async (patch: Partial<PersistentVoiceSettings>, immediate = false) => {
      setVs((prev) => (prev ? { ...prev, ...patch } : prev));
      const doSave = async () => {
        onSaveStateChange?.('saving');
        try {
          const res = await fetch('/api/v2/voice/settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
          });
          const j = await res.json().catch(() => ({}));
          if (!res.ok || !j.ok) throw new Error(j.error || 'Failed to save voice settings.');
          setVs(j.settings);
          onSaveStateChange?.('saved');
        } catch (err) {
          onSaveStateChange?.('error');
          setNotice({
            ok: false,
            text: err instanceof Error ? err.message : 'Unable to save settings.',
          });
        }
      };
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (immediate) {
        await doSave();
      } else {
        saveTimerRef.current = window.setTimeout(() => void doSave(), 240);
      }
    },
    [onSaveStateChange],
  );

  // Sync active voice ID to both SQLite voice settings and vault entry
  const handleSelectActiveVoice = async (voice: ElevenLabsVoiceOption) => {
    if (!vs) return;
    setNotice(null);
    const nextRecent = [voice.voiceId, ...(vs.recentVoiceIds ?? []).filter((id) => id !== voice.voiceId)].slice(0, 16);
    await persistPatch({ elevenLabsVoiceId: voice.voiceId, recentVoiceIds: nextRecent }, true);
    // Best-effort sync to vault's elevenlabs_voice_id so backend voice lock matches everywhere
    await fetch('/api/credentials/elevenlabs_voice_id', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: voice.voiceId }),
    }).catch(() => {});
    setNotice({ ok: true, text: `Active voice changed to ${voice.name}.` });
  };

  const handleSaveElevenLabsKey = async () => {
    const trimmed = elKeyDraft.trim();
    if (!trimmed) {
      setNotice({ ok: false, text: 'Paste your ElevenLabs API key before saving.' });
      return;
    }
    setElKeyBusy(true);
    setNotice(null);
    setElSubInfo(null);
    try {
      const res = await saveElevenLabsKey(trimmed, false);
      setElKeyDraft('');
      setElKeyVisible(false);
      setElConfigured(true);
      setElMaskedHint(res.status?.maskedKey ?? null);
      const sub = res.verification?.subscription;
      if (sub?.tier || sub?.characterLimit) {
        const parts: string[] = [];
        if (sub.tier) parts.push(`Plan: ${sub.tier}`);
        if (typeof sub.characterCount === 'number' && typeof sub.characterLimit === 'number') {
          parts.push(`${sub.characterCount.toLocaleString()} / ${sub.characterLimit.toLocaleString()} chars`);
        }
        setElSubInfo(parts.join(' · '));
      }
      setElKeyPanelOpen(false);
      onCredentialsChanged?.();
      await loadVoices();
      setNotice({ ok: true, text: 'ElevenLabs API key saved and verified.' });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to save ElevenLabs API key.',
      });
    } finally {
      setElKeyBusy(false);
    }
  };

  const handleTestElevenLabsKey = async () => {
    setElKeyBusy(true);
    setNotice(null);
    try {
      const res = await testElevenLabsConnection(elKeyDraft.trim() || undefined);
      const parts: string[] = [];
      if (res.tier) parts.push(`Plan: ${res.tier}`);
      if (typeof res.characterCount === 'number' && typeof res.characterLimit === 'number') {
        parts.push(`${res.characterCount.toLocaleString()} / ${res.characterLimit.toLocaleString()} chars`);
      }
      if (typeof res.latencyMs === 'number') parts.push(`${res.latencyMs} ms`);
      const summary = parts.join(' · ');
      setElSubInfo(summary || null);
      setNotice({
        ok: true,
        text: summary ? `ElevenLabs connected (${summary}).` : 'ElevenLabs connection verified.',
      });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'ElevenLabs verification failed.',
      });
    } finally {
      setElKeyBusy(false);
    }
  };

  const handleRemoveElevenLabsKey = async () => {
    setElKeyBusy(true);
    setNotice(null);
    try {
      await removeElevenLabsKey();
      setElConfigured(false);
      setElMaskedHint(null);
      setElSubInfo(null);
      setVoices([]);
      setElKeyPanelOpen(true);
      onCredentialsChanged?.();
      setNotice({ ok: true, text: 'ElevenLabs API key removed from encrypted vault.' });
    } catch (err) {
      setNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to remove ElevenLabs API key.',
      });
    } finally {
      setElKeyBusy(false);
    }
  };

  const activeWakePhrases = useMemo(() => {
    if (vs?.wakeWordPhrases && vs.wakeWordPhrases.length > 0) return vs.wakeWordPhrases;
    if (settings?.wakePhrases && settings.wakePhrases.length > 0) return settings.wakePhrases;
    return DEFAULT_WAKE_PHRASES;
  }, [settings?.wakePhrases, vs?.wakeWordPhrases]);

  const activeSleepPhrases = useMemo(() => {
    if (vs?.sleepPhrases && vs.sleepPhrases.length > 0) return vs.sleepPhrases;
    if (settings?.sleepCommands && settings.sleepCommands.length > 0) return settings.sleepCommands;
    return DEFAULT_SLEEP_COMMANDS.slice(0, 6);
  }, [settings?.sleepCommands, vs?.sleepPhrases]);

  const commitWakePhrases = useCallback(
    async (nextList: string[]) => {
      const cleaned = Array.from(
        new Set(nextList.map((p) => p.trim().toLowerCase()).filter((p) => p.length >= 2 && p.length <= 40)),
      ).slice(0, 8);
      if (cleaned.length === 0) return;
      onUpdateSettings?.({ wakePhrases: cleaned });
      await persistPatch({ wakeWordPhrases: cleaned }, true);
      setNotice({ ok: true, text: `Wake-up phrases updated (${cleaned[0]}${cleaned.length > 1 ? ` +${cleaned.length - 1}` : ''}).` });
    },
    [onUpdateSettings, persistPatch],
  );

  const commitSleepPhrases = useCallback(
    async (nextList: string[]) => {
      const cleaned = Array.from(
        new Set(nextList.map((p) => p.trim().toLowerCase()).filter((p) => p.length >= 2 && p.length <= 60)),
      ).slice(0, 16);
      if (cleaned.length === 0) return;
      onUpdateSettings?.({ sleepCommands: cleaned });
      await persistPatch({ sleepPhrases: cleaned }, true);
      setNotice({ ok: true, text: `Sleep phrases updated (${cleaned.length} active).` });
    },
    [onUpdateSettings, persistPatch],
  );

  const handleAddWakePhrase = () => {
    const clean = wakeDraft.trim().toLowerCase();
    if (clean.length < 2) return;
    setWakeDraft('');
    if (!activeWakePhrases.includes(clean)) {
      void commitWakePhrases([...activeWakePhrases, clean]);
    }
  };

  const handleAddSleepPhrase = () => {
    const clean = sleepDraft.trim().toLowerCase();
    if (clean.length < 2) return;
    setSleepDraft('');
    if (!activeSleepPhrases.includes(clean)) {
      void commitSleepPhrases([...activeSleepPhrases, clean]);
    }
  };

  const handleToggleFavorite = (voiceId: string) => {
    if (!vs) return;
    const exists = vs.favoriteVoiceIds.includes(voiceId);
    const next = exists
      ? vs.favoriteVoiceIds.filter((id) => id !== voiceId)
      : [voiceId, ...vs.favoriteVoiceIds];
    void persistPatch({ favoriteVoiceIds: next }, true);
  };

  const playBlobOrUrl = useCallback((url: string, voiceId: string): Promise<void> => {
    return new Promise((resolve, reject) => {
      let el = audioRef.current;
      if (!el) {
        el = new Audio();
        audioRef.current = el;
      }
      el.ontimeupdate = () => {
        setAudioProgress(el ? el.currentTime : 0);
        setAudioDuration(el && Number.isFinite(el.duration) ? el.duration : 0);
      };
      el.onended = () => {
        setPlayingVoiceId(null);
        setIsPaused(false);
        setAudioProgress(0);
        resolve();
      };
      el.onerror = () => {
        setPlayingVoiceId(null);
        setIsPaused(false);
        reject(new Error('Browser failed to decode audio preview.'));
      };
      el.src = url;
      setPlayingVoiceId(voiceId);
      setIsPaused(false);
      el.play().catch((err) => {
        setPlayingVoiceId(null);
        reject(err instanceof Error ? err : new Error('Audio playback was blocked.'));
      });
    });
  }, []);

  const handlePreviewVoice = useCallback(
    async (
      voiceId: string,
      opts?: { useHostedPreviewUrl?: string | null; regenerate?: boolean; textOverride?: string },
    ) => {
      if (playingVoiceId === voiceId && !opts?.regenerate) {
        const el = audioRef.current;
        if (el) {
          if (el.paused) {
            await el.play().catch(() => {});
            setIsPaused(false);
          } else {
            el.pause();
            setIsPaused(true);
          }
        }
        return;
      }
      stopAudio();
      setNotice(null);

      // Fast path for Library previews using authentic ElevenLabs sample URL when provided
      if (opts?.useHostedPreviewUrl && !opts?.regenerate) {
        try {
          await playBlobOrUrl(opts.useHostedPreviewUrl, voiceId);
          return;
        } catch {
          // Fall through to authenticated preview endpoint if hosted preview URL fails
        }
      }

      if (!elConfigured) {
        setNotice({
          ok: false,
          text: 'ElevenLabs API key is required to generate live voice previews.',
        });
        return;
      }

      const controller = new AbortController();
      abortRef.current = controller;
      setGeneratingVoiceId(voiceId);
      try {
        const result = await previewElevenLabsVoice({
          voiceId,
          text: opts?.textOverride ?? sampleText,
          language: vs?.language ?? 'auto',
          speed: vs?.speakingSpeed ?? 1.0,
          stability: vs?.stability ?? 0.56,
          similarityBoost: vs?.similarityBoost ?? 0.78,
          styleExaggeration: vs?.styleExaggeration ?? 0.12,
          speakerBoost: vs?.speakerBoost ?? true,
          regenerate: opts?.regenerate === true,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const url = URL.createObjectURL(result.blob);
        objectUrlsRef.current.push(url);
        if (objectUrlsRef.current.length > 20) {
          const old = objectUrlsRef.current.shift();
          if (old) URL.revokeObjectURL(old);
        }
        setStudioMeta({
          cached: result.cached,
          modelId: result.modelId,
          ttfbMs: result.ttfbMs,
          voiceId: result.voiceId,
          detectedLang: result.detectedLang,
        });
        setGeneratingVoiceId(null);
        await playBlobOrUrl(url, voiceId);
      } catch (err) {
        if (controller.signal.aborted) return;
        setGeneratingVoiceId(null);
        setNotice({
          ok: false,
          text: err instanceof Error ? err.message : 'ElevenLabs preview failed.',
        });
      }
    },
    [elConfigured, playBlobOrUrl, playingVoiceId, sampleText, stopAudio, vs],
  );

  const handleCompareAll = async () => {
    if (compareIds.length < 2 || !elConfigured) return;
    setCompareRunning(true);
    for (const id of compareIds) {
      await handlePreviewVoice(id, { regenerate: false });
    }
    setCompareRunning(false);
  };

  const handleToggleCompareVoice = (voiceId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(voiceId)) return prev.filter((id) => id !== voiceId);
      if (prev.length >= 4) return prev;
      return [...prev, voiceId];
    });
  };

  const handleToggleMicTest = async () => {
    if (micTesting) {
      stopMicTest();
      return;
    }
    setNotice(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setNotice({ ok: false, text: 'Microphone API is unavailable in this browser.' });
      return;
    }
    try {
      const constraints: MediaStreamConstraints = {
        audio: vs?.micDeviceId ? { deviceId: { exact: vs.micDeviceId } } : true,
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      micStreamRef.current = stream;
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      micCtxRef.current = ctx;
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      setMicTesting(true);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        setMicLevel(Math.min(100, Math.round((sum / data.length / 128) * 100)));
        micRafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch (err) {
      stopMicTest();
      setNotice({
        ok: false,
        text: err instanceof Error ? `Microphone error: ${err.message}` : 'Unable to access microphone.',
      });
    }
  };

  const activeVoiceObj = useMemo(() => {
    if (!vs) return null;
    return voices.find((v) => v.voiceId === vs.elevenLabsVoiceId) ?? null;
  }, [voices, vs]);

  const availableLanguages = useMemo(() => {
    const set = new Set<string>();
    for (const v of voices) {
      if (v.accent) set.add(v.accent);
      if (Array.isArray(v.verifiedLanguages)) {
        for (const vl of v.verifiedLanguages) {
          if (typeof vl === 'string' && vl.trim()) set.add(vl.trim());
        }
      }
    }
    return Array.from(set).sort();
  }, [voices]);

  const filteredVoices = useMemo(() => {
    if (!vs) return [];
    const q = libSearch.trim().toLowerCase();
    const list = voices.filter((v) => {
      if (libFilter === 'mine' && v.category !== 'cloned' && v.category !== 'generated' && v.category !== 'professional') {
        return false;
      }
      if (libFilter === 'favorites' && !vs.favoriteVoiceIds.includes(v.voiceId)) {
        return false;
      }
      if (libFilter === 'recent' && !vs.recentVoiceIds.includes(v.voiceId)) {
        return false;
      }
      if (libLang) {
        const matchesAccent = v.accent?.toLowerCase() === libLang.toLowerCase();
        const matchesVerified = v.verifiedLanguages?.some(
          (vl) => typeof vl === 'string' && vl.toLowerCase() === libLang.toLowerCase(),
        );
        if (!matchesAccent && !matchesVerified) return false;
      }
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        v.voiceId.toLowerCase().includes(q) ||
        (v.description ?? '').toLowerCase().includes(q) ||
        (v.accent ?? '').toLowerCase().includes(q) ||
        (v.useCase ?? '').toLowerCase().includes(q)
      );
    });
    if (libSort === 'category') return [...list].sort((a, b) => a.category.localeCompare(b.category));
    if (libSort === 'recent') {
      return [...list].sort((a, b) => {
        const ia = vs.recentVoiceIds.indexOf(a.voiceId);
        const ib = vs.recentVoiceIds.indexOf(b.voiceId);
        if (ia === -1 && ib === -1) return a.name.localeCompare(b.name);
        if (ia === -1) return 1;
        if (ib === -1) return -1;
        return ia - ib;
      });
    }
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [libFilter, libLang, libSearch, libSort, voices, vs]);

  const showMultilingualWarning = vs?.language === 'ur-PK' || vs?.language === 'as-IN' || vs?.language === 'ur' || vs?.language === 'as';

  return (
    <div className="space-y-8">
      {/* Section Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.068] pb-6">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8B96]">
            Exclusive Voice Engine
          </p>
          <h2 className="mt-1.5 text-[24px] font-semibold tracking-[-0.025em] text-[#F2F2F5]">
            Voice & Personality
          </h2>
          <p className="mt-1.5 max-w-2xl text-[13px] text-[#8B8B96]">
            ElevenLabs powers every spoken response across all 22 specialist brains. Zero silent browser or local TTS fallbacks.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[12px]">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                elConfigured ? 'bg-emerald-400' : elConfigured === false ? 'bg-amber-400' : 'bg-[#6E6E78]'
              }`}
            />
            <span className={elConfigured ? 'text-emerald-400' : 'text-[#A1A1AA]'}>
              {elConfigured === null
                ? 'Checking ElevenLabs…'
                : elConfigured
                  ? `Connected · ${voices.length} voices`
                  : 'ElevenLabs API key missing'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setElKeyPanelOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#101016] px-3 py-1.5 text-[11.5px] font-medium text-[#E4E4EA] transition hover:border-[#DC2626]/50 hover:text-white"
          >
            <KeyRound className="h-3.5 w-3.5 text-[#EF4444]" />
            {elKeyPanelOpen ? 'Hide Key' : elConfigured ? 'Manage Key' : 'Add Key'}
          </button>
        </div>
      </div>

      {/* Inline ElevenLabs API Key Panel */}
      {elKeyPanelOpen && (
        <div className="rounded-xl border border-[#DC2626]/25 bg-[#0D080E] p-5 space-y-3.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-2 text-[14px] font-medium text-[#F2F2F5]">
                <KeyRound className="h-4 w-4 text-[#EF4444]" />
                ElevenLabs API Key
              </h3>
              <p className="mt-0.5 text-[12px] text-[#9891AF]">
                Stored encrypted on the local server vault — never in browser localStorage.
                {elConfigured && elMaskedHint ? (
                  <>
                    {' '}Current key: <span className="font-mono text-[#E4E4EA]">{elMaskedHint}</span>
                  </>
                ) : null}
                {elSubInfo ? <span className="ml-2 text-emerald-400">{elSubInfo}</span> : null}
              </p>
            </div>
            {elConfigured && (
              <button
                type="button"
                disabled={elKeyBusy}
                onClick={() => void handleRemoveElevenLabsKey()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] font-medium text-red-300 transition hover:bg-red-500/20 disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" />
                Remove Key
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[240px] flex-1">
              <input
                type={elKeyVisible ? 'text' : 'password'}
                value={elKeyDraft}
                onChange={(e) => setElKeyDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleSaveElevenLabsKey();
                  }
                }}
                placeholder={elConfigured ? 'Enter a new key to replace current…' : 'Paste your ElevenLabs key (sk_…)'}
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-lg border border-white/[0.1] bg-[#08060B] py-2 pl-3 pr-9 font-mono text-[12px] text-[#F2F2F5] placeholder-[#6E6E78] outline-none focus:border-[#DC2626]/60"
              />
              <button
                type="button"
                onClick={() => setElKeyVisible((v) => !v)}
                aria-label={elKeyVisible ? 'Hide API key' : 'Show API key'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8B8B96] hover:text-white"
              >
                {elKeyVisible ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <button
              type="button"
              disabled={elKeyBusy || !elKeyDraft.trim()}
              onClick={() => void handleSaveElevenLabsKey()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#DC2626] px-4 py-2 text-[12px] font-medium text-white transition hover:bg-[#EF4444] disabled:opacity-45"
            >
              {elKeyBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              Save &amp; Verify
            </button>
            {(elConfigured || elKeyDraft.trim()) && (
              <button
                type="button"
                disabled={elKeyBusy}
                onClick={() => void handleTestElevenLabsKey()}
                className="rounded-lg border border-white/[0.1] bg-[#101016] px-3.5 py-2 text-[12px] text-[#E4E4EA] transition hover:border-white/[0.2] disabled:opacity-45"
              >
                Test Connection
              </button>
            )}
          </div>
        </div>
      )}

      {/* Sub-navigation underline tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-white/[0.068]">
        {SUB_TABS.map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`relative shrink-0 px-3.5 pb-3 text-[13px] font-medium transition ${
                active ? 'text-[#F2F2F5]' : 'text-[#8B8B96] hover:text-[#D4D4DC]'
              }`}
            >
              {t.label}
              {active && (
                <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#DC2626]" />
              )}
            </button>
          );
        })}
      </div>

      {notice && (
        <div
          className={`flex items-start gap-2.5 rounded-lg border px-4 py-2.5 text-[12px] ${
            notice.ok
              ? 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-300'
              : 'border-[#DC2626]/35 bg-[#DC2626]/[0.08] text-red-300'
          }`}
        >
          {notice.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {loadingSettings || !vs ? (
        <div className="flex items-center gap-2 py-12 text-[13px] text-[#8B8B96]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading voice settings…
        </div>
      ) : (
        <>
          {/* 1. VOICE LIBRARY */}
          {subTab === 'library' && (
            <div className="space-y-7">
              {/* Prominent Active Voice Profile */}
              <div className="flex flex-wrap items-center justify-between gap-5 rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-5">
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#EF4444]">
                    Active Voice Profile
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-baseline gap-3">
                    <span className="text-[20px] font-semibold tracking-tight text-[#F2F2F5]">
                      {activeVoiceObj?.name ?? 'Configured Voice'}
                    </span>
                    <span className="font-mono text-[12px] tabular-nums text-[#6E6E78]">
                      {vs.elevenLabsVoiceId}
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] text-[#8B8B96]">
                    {activeVoiceObj
                      ? [activeVoiceObj.category, activeVoiceObj.accent, activeVoiceObj.gender, activeVoiceObj.useCase]
                          .filter(Boolean)
                          .join(' · ')
                      : elConfigured
                        ? 'Voice ID locked across all 22 specialist brains.'
                        : 'Add your ElevenLabs API key in Connections & Security to browse voices and enable live speech.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleFavorite(vs.elevenLabsVoiceId)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[12px] transition ${
                      vs.favoriteVoiceIds.includes(vs.elevenLabsVoiceId)
                        ? 'border-[#DC2626]/50 bg-[#DC2626]/12 text-[#EF4444]'
                        : 'border-white/[0.09] bg-[#101016] text-[#A1A1AA] hover:text-[#F2F2F5]'
                    }`}
                  >
                    <Heart
                      className="h-3.5 w-3.5"
                      fill={vs.favoriteVoiceIds.includes(vs.elevenLabsVoiceId) ? 'currentColor' : 'none'}
                    />
                    {vs.favoriteVoiceIds.includes(vs.elevenLabsVoiceId) ? 'Favourited' : 'Favourite'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void handlePreviewVoice(vs.elevenLabsVoiceId, {
                        useHostedPreviewUrl: activeVoiceObj?.previewUrl,
                      })
                    }
                    disabled={!elConfigured && !activeVoiceObj?.previewUrl}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#DC2626] px-4 py-2 text-[12px] font-medium text-white transition hover:bg-[#EF4444] disabled:opacity-45"
                  >
                    {generatingVoiceId === vs.elevenLabsVoiceId ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : playingVoiceId === vs.elevenLabsVoiceId && !isPaused ? (
                      <Pause className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    {playingVoiceId === vs.elevenLabsVoiceId && !isPaused ? 'Pause' : 'Preview Voice'}
                  </button>
                </div>
              </div>

              {/* Unconfigured truthful prompt — zero fake voices */}
              {!elConfigured ? (
                <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.04] p-6">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
                    <div className="space-y-3">
                      <div>
                        <h3 className="text-[14px] font-medium text-[#F2F2F5]">
                          ElevenLabs API key required to load your voice library
                        </h3>
                        <p className="mt-1 text-[12px] leading-relaxed text-[#A1A1AA]">
                          VISION only displays authentic voices fetched directly from your authenticated ElevenLabs account — never mock or placeholder voices. Your saved Voice ID (<span className="font-mono text-[#E4E4EA]">{vs.elevenLabsVoiceId}</span>) is preserved and will activate immediately once your key is added.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setElKeyPanelOpen(true)}
                          className="rounded-lg bg-[#DC2626] px-4 py-2 text-[12px] font-medium text-white transition hover:bg-[#EF4444]"
                        >
                          Add ElevenLabs Key
                        </button>
                        <button
                          type="button"
                          onClick={() => void loadAll()}
                          className="rounded-lg border border-white/[0.1] bg-[#101016] px-3.5 py-2 text-[12px] text-[#D4D4DC] hover:border-white/[0.2]"
                        >
                          Retry Connection
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {/* Controls row */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex rounded-lg border border-white/[0.08] bg-[#0B0B0F] p-0.5 text-[12px]">
                      {([
                        ['all', 'All'],
                        ['mine', 'My Voices'],
                        ['favorites', `Favourites (${vs.favoriteVoiceIds.length})`],
                        ['recent', 'Recently Used'],
                      ] as const).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setLibFilter(key)}
                          className={`rounded-md px-3 py-1 transition ${
                            libFilter === key
                              ? 'bg-[#DC2626]/20 text-[#F2F2F5]'
                              : 'text-[#8B8B96] hover:text-[#D4D4DC]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6E6E78]" />
                        <input
                          type="text"
                          value={libSearch}
                          onChange={(e) => setLibSearch(e.target.value)}
                          placeholder="Search voices…"
                          className="w-44 rounded-lg border border-white/[0.08] bg-[#0B0B0F] py-1.5 pl-8 pr-3 text-[12px] text-[#F2F2F5] placeholder-[#6E6E78] outline-none focus:border-[#DC2626]/50"
                        />
                      </div>
                      {availableLanguages.length > 0 && (
                        <select
                          value={libLang}
                          onChange={(e) => setLibLang(e.target.value)}
                          className="rounded-lg border border-white/[0.08] bg-[#0B0B0F] px-2.5 py-1.5 text-[12px] text-[#E4E4EA] outline-none"
                        >
                          <option value="">All accents / languages</option>
                          {availableLanguages.map((l) => (
                            <option key={l} value={l}>{l}</option>
                          ))}
                        </select>
                      )}
                      <select
                        value={libSort}
                        onChange={(e) => setLibSort(e.target.value as 'name' | 'category' | 'recent')}
                        className="rounded-lg border border-white/[0.08] bg-[#0B0B0F] px-2.5 py-1.5 text-[12px] text-[#E4E4EA] outline-none"
                      >
                        <option value="name">Sort: Name</option>
                        <option value="category">Sort: Category</option>
                        <option value="recent">Sort: Recent</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => void loadVoices()}
                        disabled={voicesLoading}
                        aria-label="Refresh voice library"
                        className="rounded-lg border border-white/[0.08] bg-[#0B0B0F] p-1.5 text-[#8B8B96] hover:text-[#F2F2F5]"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${voicesLoading ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>

                  {voicesError && (
                    <div className="rounded-lg border border-[#DC2626]/35 bg-[#DC2626]/[0.08] px-4 py-2.5 text-[12px] text-red-300">
                      {voicesError}
                    </div>
                  )}

                  {/* Voices list */}
                  {voicesLoading && voices.length === 0 ? (
                    <div className="flex items-center gap-2 py-10 text-[13px] text-[#8B8B96]">
                      <Loader2 className="h-4 w-4 animate-spin" /> Fetching authentic voices from ElevenLabs…
                    </div>
                  ) : filteredVoices.length === 0 ? (
                    <div className="border-y border-white/[0.068] py-10 text-center text-[13px] text-[#6E6E78]">
                      No voices match your current filter.
                    </div>
                  ) : (
                    <div className="divide-y divide-white/[0.06] border-y border-white/[0.068]">
                      {filteredVoices.map((voice) => {
                        const isActive = voice.voiceId === vs.elevenLabsVoiceId;
                        const isFav = vs.favoriteVoiceIds.includes(voice.voiceId);
                        const isPlaying = playingVoiceId === voice.voiceId && !isPaused;
                        const isGen = generatingVoiceId === voice.voiceId;
                        return (
                          <div
                            key={voice.voiceId}
                            className={`flex flex-wrap items-center justify-between gap-4 py-3.5 transition ${
                              isActive ? 'bg-[#DC2626]/[0.04] px-3 -mx-3 rounded-lg' : ''
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2.5">
                                <span className="text-[14px] font-medium text-[#F2F2F5]">
                                  {voice.name}
                                </span>
                                {isActive && (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#EF4444]">
                                    <Check className="h-3 w-3" /> Active
                                  </span>
                                )}
                                <span className="font-mono text-[10px] text-[#6E6E78]">
                                  {voice.category}
                                </span>
                              </div>
                              <div className="mt-0.5 flex flex-wrap gap-x-2 text-[12px] text-[#8B8B96]">
                                {[voice.accent, voice.gender, voice.age, voice.useCase, voice.descriptive]
                                  .filter(Boolean)
                                  .join(' · ') || voice.description || voice.voiceId}
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleToggleFavorite(voice.voiceId)}
                                aria-label="Toggle favourite"
                                className={`rounded-lg border p-2 transition ${
                                  isFav
                                    ? 'border-[#DC2626]/40 text-[#EF4444]'
                                    : 'border-white/[0.08] text-[#6E6E78] hover:text-[#E4E4EA]'
                                }`}
                              >
                                <Heart className="h-3.5 w-3.5" fill={isFav ? 'currentColor' : 'none'} />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handlePreviewVoice(voice.voiceId, {
                                    useHostedPreviewUrl: voice.previewUrl,
                                  })
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#101016] px-3 py-1.5 text-[12px] text-[#E4E4EA] hover:border-white/[0.18]"
                              >
                                {isGen ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : isPlaying ? (
                                  <Pause className="h-3.5 w-3.5 text-[#EF4444]" />
                                ) : (
                                  <Play className="h-3.5 w-3.5" />
                                )}
                                {isPlaying ? 'Pause' : 'Preview'}
                              </button>
                              <button
                                type="button"
                                disabled={isActive}
                                onClick={() => void handleSelectActiveVoice(voice)}
                                className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                                  isActive
                                    ? 'text-[#6E6E78]'
                                    : 'border border-[#DC2626]/40 bg-[#DC2626]/12 text-[#F2F2F5] hover:bg-[#DC2626]/22'
                                }`}
                              >
                                {isActive ? 'Selected' : 'Select'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* 2. PREVIEW STUDIO & VOICE COMPARISON */}
          {subTab === 'studio' && (
            <div className="space-y-8">
              {!elConfigured && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/25 bg-amber-500/[0.05] px-4 py-3 text-[12px] text-amber-200">
                  <span>Add ELEVENLABS_API_KEY in Connections & Security to generate live audio previews.</span>
                  <button
                    type="button"
                    onClick={() => setElKeyPanelOpen(true)}
                    className="font-medium text-[#EF4444] hover:underline"
                  >
                    Add ElevenLabs Key
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
                {/* Left: script + transport */}
                <div className="space-y-4 lg:col-span-2">
                  <div>
                    <div className="flex items-center justify-between">
                      <label className="text-[13px] font-medium text-[#D4D4DC]">Preview Script</label>
                      <span className="font-mono text-[11px] tabular-nums text-[#6E6E78]">
                        {sampleText.length} / 500
                      </span>
                    </div>
                    <textarea
                      rows={4}
                      maxLength={500}
                      value={sampleText}
                      onChange={(e) => setSampleText(e.target.value)}
                      placeholder="Type text to audition your active voice…"
                      className="mt-2 w-full rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-3.5 text-[13px] leading-relaxed text-[#F2F2F5] outline-none focus:border-[#DC2626]/50"
                    />
                  </div>

                  {/* Quick playback bar */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={!elConfigured || generatingVoiceId !== null}
                      onClick={() => void handlePreviewVoice(vs.elevenLabsVoiceId, { regenerate: false })}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#DC2626] px-4 py-2 text-[12px] font-medium text-white transition hover:bg-[#EF4444] disabled:opacity-45"
                    >
                      {generatingVoiceId === vs.elevenLabsVoiceId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : playingVoiceId === vs.elevenLabsVoiceId && !isPaused ? (
                        <Pause className="h-3.5 w-3.5" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                      {playingVoiceId === vs.elevenLabsVoiceId && !isPaused ? 'Pause' : 'Generate & Play'}
                    </button>
                    <button
                      type="button"
                      disabled={!elConfigured || generatingVoiceId !== null}
                      onClick={() => void handlePreviewVoice(vs.elevenLabsVoiceId, { regenerate: true })}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#101016] px-3.5 py-2 text-[12px] text-[#E4E4EA] hover:border-white/[0.18] disabled:opacity-45"
                    >
                      <RefreshCw className="h-3.5 w-3.5" /> Regenerate
                    </button>
                    <button
                      type="button"
                      disabled={!playingVoiceId && !generatingVoiceId}
                      onClick={stopAudio}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] bg-[#101016] px-3.5 py-2 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5] disabled:opacity-40"
                    >
                      <Square className="h-3 w-3" /> Stop
                    </button>
                  </div>

                  {/* Audio progress bar */}
                  <div className="space-y-1.5">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                      <div
                        className="h-full rounded-full bg-[#DC2626] transition-[width] duration-100"
                        style={{
                          width: audioDuration > 0 ? `${Math.min(100, (audioProgress / audioDuration) * 100)}%` : '0%',
                        }}
                      />
                    </div>
                    <div className="flex flex-wrap justify-between gap-2 font-mono text-[11px] tabular-nums text-[#6E6E78]">
                      <span>
                        {audioProgress.toFixed(1)}s / {audioDuration.toFixed(1)}s
                      </span>
                      {studioMeta && (
                        <span>
                          {studioMeta.cached ? 'cache hit' : 'fresh'} · {studioMeta.modelId} · {studioMeta.ttfbMs} ms TTFB
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right: Live studio parameter sliders */}
                <div className="space-y-4 border-t border-white/[0.068] pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                  <div>
                    <label className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Preview Language</label>
                    <select
                      value={vs.language}
                      onChange={(e) => void persistPatch({ language: e.target.value as VoicePhase2Language }, true)}
                      className="mt-1.5 w-full rounded-lg border border-white/[0.08] bg-[#0B0B0F] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none"
                    >
                      {LANGUAGE_OPTIONS.map((l) => (
                        <option key={l.value} value={l.value}>{l.label}</option>
                      ))}
                    </select>
                  </div>
                  <SliderControl
                    label="Speaking Speed"
                    value={vs.speakingSpeed}
                    min={0.7}
                    max={1.2}
                    step={0.05}
                    suffix="×"
                    onChange={(v) => void persistPatch({ speakingSpeed: v })}
                  />
                  <SliderControl
                    label="Stability"
                    value={vs.stability}
                    min={0}
                    max={1}
                    step={0.02}
                    onChange={(v) => void persistPatch({ stability: v })}
                  />
                  <SliderControl
                    label="Similarity Boost"
                    value={vs.similarityBoost}
                    min={0}
                    max={1}
                    step={0.02}
                    onChange={(v) => void persistPatch({ similarityBoost: v })}
                  />
                  <SliderControl
                    label="Style Exaggeration"
                    value={vs.styleExaggeration}
                    min={0}
                    max={1}
                    step={0.02}
                    onChange={(v) => void persistPatch({ styleExaggeration: v })}
                  />
                  <InlineToggle
                    label="Speaker Boost"
                    checked={vs.speakerBoost}
                    onChange={(v) => void persistPatch({ speakerBoost: v }, true)}
                  />
                </div>
              </div>

              {/* Side-by-side Voice Comparison */}
              <div className="space-y-4 border-t border-white/[0.068] pt-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-[14px] font-medium text-[#F2F2F5]">Voice Comparison</h3>
                    <p className="text-[12px] text-[#6E6E78]">
                      Select 2–4 voices to audition the exact same script with cached previews.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!elConfigured || compareIds.length < 2 || compareRunning}
                    onClick={() => void handleCompareAll()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC2626]/40 bg-[#DC2626]/12 px-3.5 py-2 text-[12px] font-medium text-[#F2F2F5] transition hover:bg-[#DC2626]/22 disabled:opacity-40"
                  >
                    {compareRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                    Play All ({compareIds.length})
                  </button>
                </div>

                {voices.length === 0 ? (
                  <p className="text-[12px] text-[#6E6E78]">
                    Load your ElevenLabs voice library first to compare voices side by side.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {voices.slice(0, 12).map((voice) => {
                      const picked = compareIds.includes(voice.voiceId);
                      const isPlaying = playingVoiceId === voice.voiceId && !isPaused;
                      return (
                        <div
                          key={voice.voiceId}
                          className={`rounded-xl border p-3.5 transition ${
                            picked
                              ? 'border-[#DC2626]/50 bg-[#DC2626]/[0.07]'
                              : 'border-white/[0.068] bg-[#0B0B0F]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="truncate text-[13px] font-medium text-[#F2F2F5]">
                                {voice.name}
                              </div>
                              <div className="truncate text-[11px] text-[#6E6E78]">
                                {voice.accent || voice.category}
                              </div>
                            </div>
                            <input
                              type="checkbox"
                              checked={picked}
                              onChange={() => handleToggleCompareVoice(voice.voiceId)}
                              aria-label={`Compare ${voice.name}`}
                              className="mt-0.5 accent-[#DC2626]"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => void handlePreviewVoice(voice.voiceId, { regenerate: false })}
                            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-white/[0.08] bg-[#101016] py-1.5 text-[11px] text-[#E4E4EA] hover:border-white/[0.18]"
                          >
                            {generatingVoiceId === voice.voiceId ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : isPlaying ? (
                              <Pause className="h-3 w-3 text-[#EF4444]" />
                            ) : (
                              <Play className="h-3 w-3" />
                            )}
                            {isPlaying ? 'Pause' : 'Play Sample'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3. VOICE SETTINGS & LANGUAGE */}
          {subTab === 'tuning' && (
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-2">
              <div className="space-y-6">
                <div>
                  <h3 className="text-[14px] font-medium text-[#F2F2F5]">Synthesis Tuning</h3>
                  <p className="mt-0.5 text-[12px] text-[#6E6E78]">
                    Persisted in SQLite and applied to every ElevenLabs streaming utterance.
                  </p>
                </div>
                <SliderControl
                  label="Speaking Speed"
                  value={vs.speakingSpeed}
                  min={0.7}
                  max={1.2}
                  step={0.05}
                  suffix="×"
                  onChange={(v) => void persistPatch({ speakingSpeed: v })}
                />
                <SliderControl
                  label="Stability"
                  value={vs.stability}
                  min={0}
                  max={1}
                  step={0.02}
                  onChange={(v) => void persistPatch({ stability: v })}
                />
                <SliderControl
                  label="Similarity Boost"
                  value={vs.similarityBoost}
                  min={0}
                  max={1}
                  step={0.02}
                  onChange={(v) => void persistPatch({ similarityBoost: v })}
                />
                <SliderControl
                  label="Style Exaggeration"
                  value={vs.styleExaggeration}
                  min={0}
                  max={1}
                  step={0.02}
                  onChange={(v) => void persistPatch({ styleExaggeration: v })}
                />
                <SliderControl
                  label="Response Delay (ms)"
                  value={vs.responseDelayMs}
                  min={0}
                  max={1500}
                  step={50}
                  suffix=" ms"
                  onChange={(v) => void persistPatch({ responseDelayMs: v })}
                />
                <InlineToggle
                  label="Speaker Boost"
                  description="Enhances clarity and similarity to the target ElevenLabs voice"
                  checked={vs.speakerBoost}
                  onChange={(v) => void persistPatch({ speakerBoost: v }, true)}
                />
                <div className="rounded-lg border border-white/[0.068] bg-[#0B0B0F] p-3.5 text-[12px] text-[#8B8B96]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#E4E4EA]">
                    <Volume2 className="h-3.5 w-3.5 text-[#EF4444]" /> Streaming Speech Active
                  </span>
                  <p className="mt-1">
                    Audio streams progressively via PCM 24kHz with automatic MP3 fallback if your ElevenLabs tier limits raw PCM.
                  </p>
                </div>
              </div>

              <div className="space-y-6">
                <div>
                  <h3 className="text-[14px] font-medium text-[#F2F2F5]">Language & Pronunciation</h3>
                  <p className="mt-0.5 text-[12px] text-[#6E6E78]">
                    Select your primary spoken language and code-switching preference.
                  </p>
                </div>
                <div className="divide-y divide-white/[0.06] border-y border-white/[0.068]">
                  {LANGUAGE_OPTIONS.map((opt) => {
                    const selected = vs.language === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => void persistPatch({ language: opt.value }, true)}
                        className="flex w-full items-center justify-between py-3 text-left transition hover:bg-white/[0.02] px-2 -mx-2 rounded-lg"
                      >
                        <div>
                          <div className="text-[13px] font-medium text-[#F2F2F5]">{opt.label}</div>
                          {opt.note && <div className="text-[11px] text-[#6E6E78]">{opt.note}</div>}
                        </div>
                        <span
                          className={`h-4 w-4 rounded-full border ${
                            selected ? 'border-[#DC2626] bg-[#DC2626]' : 'border-white/[0.2]'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>

                {showMultilingualWarning && (
                  <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/[0.06] p-3.5 text-[12px] text-amber-200">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      Urdu and Assamese route to <span className="font-mono">eleven_v3</span>. Verify that your ElevenLabs plan supports this model and expect slightly higher first-byte latency than Flash v2.5.
                    </span>
                  </div>
                )}

                <InlineToggle
                  label="Hinglish Code-Switching"
                  description="Allow natural Hindi + English mixing in speech and replies"
                  checked={vs.hinglishSwitching}
                  onChange={(v) => void persistPatch({ hinglishSwitching: v }, true)}
                />
              </div>
            </div>
          )}

          {/* 4. CONVERSATION MODES & MIC */}
          {subTab === 'conversation' && (
            <div className="space-y-8">
              <div className="space-y-3">
                <h3 className="text-[14px] font-medium text-[#F2F2F5]">Conversation Mode</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {CONVERSATION_MODES.map((m) => {
                    const active = vs.conversationMode === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => void persistPatch({ conversationMode: m.id }, true)}
                        className={`rounded-xl border p-4 text-left transition ${
                          active
                            ? 'border-[#DC2626]/60 bg-[#DC2626]/[0.09]'
                            : 'border-white/[0.068] bg-[#0B0B0F] hover:border-white/[0.15]'
                        }`}
                      >
                        <div className="text-[13px] font-medium text-[#F2F2F5]">{m.label}</div>
                        <div className="mt-1 text-[12px] text-[#8B8B96]">{m.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Wake-Up & Sleep Phrases */}
              <div className="space-y-5 border-t border-white/[0.068] pt-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-[14px] font-medium text-[#F2F2F5]">Wake-Up &amp; Sleep Phrases</h3>
                    <p className="mt-0.5 text-[12px] text-[#8B8B96]">
                      Detected locally in the browser so waking up or putting VISION to sleep never wastes API tokens.
                    </p>
                  </div>
                  {settings && onUpdateSettings && (
                    <div className="shrink-0">
                      <InlineToggle
                        label="Wake-Word Standby"
                        checked={settings.wakeWordEnabled}
                        onChange={(v) => onUpdateSettings({ wakeWordEnabled: v })}
                      />
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  {/* Wake-Up Phrases */}
                  <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-medium text-[#F2F2F5]">Wake-Up Phrases</span>
                      <button
                        type="button"
                        onClick={() => void commitWakePhrases(DEFAULT_WAKE_PHRASES)}
                        className="text-[11px] text-[#9891AF] hover:text-white"
                      >
                        Reset defaults
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeWakePhrases.map((phrase) => (
                        <span
                          key={phrase}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/[0.08] px-2.5 py-1 text-[11.5px] text-emerald-200"
                        >
                          <span>&ldquo;{phrase}&rdquo;</span>
                          {activeWakePhrases.length > 1 && (
                            <button
                              type="button"
                              aria-label={`Remove wake phrase ${phrase}`}
                              onClick={() =>
                                void commitWakePhrases(activeWakePhrases.filter((p) => p !== phrase))
                              }
                              className="text-emerald-300/70 hover:text-white"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={wakeDraft}
                        onChange={(e) => setWakeDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddWakePhrase();
                          }
                        }}
                        placeholder="e.g. hey buddy, computer"
                        className="flex-1 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#F2F2F5] placeholder-[#6E6E78] outline-none focus:border-[#DC2626]/55"
                      />
                      <button
                        type="button"
                        onClick={handleAddWakePhrase}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:border-[#DC2626]/50"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add
                      </button>
                    </div>
                  </div>

                  {/* Sleep Phrases */}
                  <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#0B0B0F] p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-medium text-[#F2F2F5]">Sleep Phrases</span>
                      <button
                        type="button"
                        onClick={() => void commitSleepPhrases(DEFAULT_SLEEP_COMMANDS.slice(0, 6))}
                        className="text-[11px] text-[#9891AF] hover:text-white"
                      >
                        Reset defaults
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeSleepPhrases.map((phrase) => (
                        <span
                          key={phrase}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/25 bg-violet-500/[0.08] px-2.5 py-1 text-[11.5px] text-violet-200"
                        >
                          <span>&ldquo;{phrase}&rdquo;</span>
                          {activeSleepPhrases.length > 1 && (
                            <button
                              type="button"
                              aria-label={`Remove sleep phrase ${phrase}`}
                              onClick={() =>
                                void commitSleepPhrases(activeSleepPhrases.filter((p) => p !== phrase))
                              }
                              className="text-violet-300/70 hover:text-white"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={sleepDraft}
                        onChange={(e) => setSleepDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddSleepPhrase();
                          }
                        }}
                        placeholder="e.g. rest now, go quiet"
                        className="flex-1 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#F2F2F5] placeholder-[#6E6E78] outline-none focus:border-[#DC2626]/55"
                      />
                      <button
                        type="button"
                        onClick={handleAddSleepPhrase}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:border-[#DC2626]/50"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Microphone selection & live test */}
              <div className="grid grid-cols-1 gap-8 border-t border-white/[0.068] pt-6 lg:grid-cols-2">
                <div className="space-y-4">
                  <h3 className="text-[14px] font-medium text-[#F2F2F5]">Microphone Input</h3>
                  <div>
                    <label className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Device</label>
                    <select
                      value={vs.micDeviceId}
                      onChange={(e) => void persistPatch({ micDeviceId: e.target.value }, true)}
                      className="mt-1.5 w-full rounded-lg border border-white/[0.08] bg-[#0B0B0F] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none"
                    >
                      <option value="">System Default Microphone</option>
                      {mics.map((m, idx) => (
                        <option key={m.deviceId || idx} value={m.deviceId}>
                          {m.label || `Microphone ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void handleToggleMicTest()}
                      className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-[12px] font-medium transition ${
                        micTesting
                          ? 'border-[#DC2626]/60 bg-[#DC2626]/18 text-[#F2F2F5]'
                          : 'border-white/[0.09] bg-[#101016] text-[#E4E4EA] hover:border-white/[0.18]'
                      }`}
                    >
                      {micTesting ? <MicOff className="h-3.5 w-3.5 text-[#EF4444]" /> : <Mic className="h-3.5 w-3.5" />}
                      {micTesting ? 'Stop Mic Test' : 'Start Live Mic Test'}
                    </button>
                    {micTesting && (
                      <span className="font-mono text-[12px] tabular-nums text-[#8B8B96]">
                        {micLevel}%
                      </span>
                    )}
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className="h-full rounded-full bg-[#DC2626] transition-[width] duration-75"
                      style={{ width: `${micLevel}%` }}
                    />
                  </div>
                </div>

                <div className="space-y-4">
                  <h3 className="text-[14px] font-medium text-[#F2F2F5]">Detection & Hotkeys</h3>
                  <SliderControl
                    label="Wake-Word Sensitivity"
                    value={vs.wakeWordSensitivity}
                    min={0.1}
                    max={1}
                    step={0.05}
                    onChange={(v) => void persistPatch({ wakeWordSensitivity: v })}
                  />
                  <SliderControl
                    label="VAD Silence Window"
                    value={vs.vadEndWindowMs}
                    min={300}
                    max={2500}
                    step={50}
                    suffix=" ms"
                    onChange={(v) => void persistPatch({ vadEndWindowMs: v })}
                  />
                  <div>
                    <label className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Push-to-Talk Hotkey</label>
                    <input
                      type="text"
                      value={vs.pushToTalkHotkey}
                      onChange={(e) => void persistPatch({ pushToTalkHotkey: e.target.value })}
                      className="mt-1.5 w-full rounded-lg border border-white/[0.08] bg-[#0B0B0F] px-3 py-2 font-mono text-[12px] text-[#F2F2F5] outline-none focus:border-[#DC2626]/50"
                    />
                  </div>
                  <InlineToggle
                    label="Silent Text Mode"
                    description="Suppress spoken playback while still showing replies on screen"
                    checked={vs.silentTextMode}
                    onChange={(v) => void persistPatch({ silentTextMode: v }, true)}
                  />
                </div>
              </div>

              {/* Collapsible DSP Chain */}
              <div className="border-t border-white/[0.068] pt-5">
                <button
                  type="button"
                  onClick={() => setDspOpen((v) => !v)}
                  className="flex w-full items-center justify-between text-left"
                >
                  <span className="text-[13px] font-medium text-[#D4D4DC]">
                    Advanced Post-Processing (DSP Chain)
                  </span>
                  {dspOpen ? (
                    <ChevronDown className="h-4 w-4 text-[#8B8B96]" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-[#8B8B96]" />
                  )}
                </button>
                {dspOpen && (
                  <div className="mt-4 space-y-3 text-[12px] text-[#8B8B96]">
                    <p>
                      Local DSP applies optional metallic resonance and loudness shaping after ElevenLabs synthesis without altering your selected voice identity.
                    </p>
                    <SliderControl
                      label="Metallic DSP Intensity"
                      value={vs.dsp?.metallicIntensity ?? 0}
                      min={0}
                      max={100}
                      step={5}
                      suffix="%"
                      onChange={(val) =>
                        void persistPatch({ dsp: { ...vs.dsp, metallicIntensity: val } })
                      }
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 5. PERSONALITY */}
          {subTab === 'personality' && (
            <div className="space-y-8">
              <div className="flex items-start gap-3 rounded-xl border border-white/[0.068] bg-[#0B0B0F] p-4 text-[12px] text-[#A1A1AA]">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
                <span>
                  Changes persist to SQLite and are automatically injected into VISION&apos;s unified Nemotron system prompt on every new chat turn.
                </span>
              </div>

              <div className="space-y-3">
                <h3 className="text-[14px] font-medium text-[#F2F2F5]">Response Style</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  {RESPONSE_STYLES.map((style) => {
                    const active = vs.personality.responseStyle === style.id;
                    return (
                      <button
                        key={style.id}
                        type="button"
                        onClick={() =>
                          void persistPatch(
                            { personality: { ...vs.personality, responseStyle: style.id } },
                            true,
                          )
                        }
                        className={`rounded-xl border p-3.5 text-left transition ${
                          active
                            ? 'border-[#DC2626]/60 bg-[#DC2626]/[0.09]'
                            : 'border-white/[0.068] bg-[#0B0B0F] hover:border-white/[0.15]'
                        }`}
                      >
                        <div className="text-[13px] font-medium text-[#F2F2F5]">{style.label}</div>
                        <div className="mt-1 text-[11px] leading-snug text-[#8B8B96]">{style.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-x-10 gap-y-6 border-t border-white/[0.068] pt-6 sm:grid-cols-2">
                <SliderControl
                  label="Warmth"
                  value={vs.personality.warmth}
                  min={0}
                  max={1}
                  step={0.05}
                  hintLeft="Reserved"
                  hintRight="Warm"
                  onChange={(v) =>
                    void persistPatch({ personality: { ...vs.personality, warmth: v } })
                  }
                />
                <SliderControl
                  label="Formality"
                  value={vs.personality.formality}
                  min={0}
                  max={1}
                  step={0.05}
                  hintLeft="Casual"
                  hintRight="Formal"
                  onChange={(v) =>
                    void persistPatch({ personality: { ...vs.personality, formality: v } })
                  }
                />
                <SliderControl
                  label="Humour"
                  value={vs.personality.humor}
                  min={0}
                  max={1}
                  step={0.05}
                  hintLeft="Serious"
                  hintRight="Witty"
                  onChange={(v) =>
                    void persistPatch({ personality: { ...vs.personality, humor: v } })
                  }
                />
                <SliderControl
                  label="Conciseness"
                  value={vs.personality.conciseness}
                  min={0}
                  max={1}
                  step={0.05}
                  hintLeft="Detailed"
                  hintRight="Brief"
                  onChange={(v) =>
                    void persistPatch({ personality: { ...vs.personality, conciseness: v } })
                  }
                />
                <SliderControl
                  label="Emotional Expression"
                  value={vs.personality.emotionalExpression}
                  min={0}
                  max={1}
                  step={0.05}
                  hintLeft="Measured"
                  hintRight="Expressive"
                  onChange={(v) =>
                    void persistPatch({ personality: { ...vs.personality, emotionalExpression: v } })
                  }
                />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

const SliderControl: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  suffix?: string;
  hintLeft?: string;
  hintRight?: string;
  onChange: (next: number) => void;
}> = ({ label, value, min, max, step, suffix, hintLeft, hintRight, onChange }) => (
  <div>
    <div className="flex items-center justify-between text-[12px]">
      <span className="text-[#D4D4DC]">{label}</span>
      <span className="font-mono tabular-nums text-[#8B8B96]">
        {suffix ? `${step >= 1 ? Math.round(value) : value.toFixed(2)}${suffix}` : `${Math.round(value * 100)}%`}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="mt-2 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/[0.08] accent-[#DC2626]"
    />
    {(hintLeft || hintRight) && (
      <div className="mt-1 flex justify-between text-[10px] text-[#6E6E78]">
        <span>{hintLeft}</span>
        <span>{hintRight}</span>
      </div>
    )}
  </div>
);

const InlineToggle: React.FC<{
  label: string;
  description?: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}> = ({ label, description, checked, onChange }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className="flex w-full items-center justify-between gap-4 py-1 text-left"
  >
    <div>
      <div className="text-[12px] font-medium text-[#E4E4EA]">{label}</div>
      {description && <div className="text-[11px] text-[#6E6E78]">{description}</div>}
    </div>
    <span
      role="switch"
      aria-checked={checked}
      className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition ${
        checked ? 'bg-[#DC2626]' : 'bg-white/[0.12]'
      }`}
    >
      <span
        className={`mt-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
          checked ? 'translate-x-4.5' : 'translate-x-0.5'
        }`}
      />
    </span>
  </button>
);
