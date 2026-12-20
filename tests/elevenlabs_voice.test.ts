import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import {
  DEFAULT_ELEVENLABS_FAST_MODEL,
  DEFAULT_ELEVENLABS_MULTILINGUAL_MODEL,
  sanitizeElevenLabsError,
  sanitizeElevenLabsVoiceId,
  selectElevenLabsModelForText,
  streamElevenLabsTts,
  verifyElevenLabsKey,
} from '../src/services/voice/elevenLabsService.ts';
import { synthesizeWithFallback } from '../src/services/voice/ttsGateway.ts';
import { SentenceChunker, BargeInController } from '../src/services/voice/voiceTurnEngine.ts';
import {
  loadVoiceSettings,
  resetVoiceSettingsSchemaFlag,
  saveVoiceSettings,
} from '../src/services/voice/voiceSettingsStore.ts';
import {
  attachAudioEngineBridge,
  getLocalAudioEngineStatus,
  subscribeAudioEngineEvents,
  verifyAudioEngineToken,
} from '../src/services/voice/audioEngineBridge.ts';
import {
  detectSleepCommand,
  detectSpokenLanguage,
  detectWakeWord,
} from '../src/services/voiceEngine.ts';
import {
  EncryptedFileCredentialVault,
  maskSecretKey,
} from '../src/services/credentialStore.ts';

describe('ElevenLabs hybrid model routing & single voice identity', () => {
  it('routes EN, HI, and Hinglish to eleven_flash_v2_5 and UR/AS to eleven_v3', () => {
    const en = selectElevenLabsModelForText({ text: 'Systems online. Ready to assist.' });
    assert.equal(en.modelId, DEFAULT_ELEVENLABS_FAST_MODEL);
    assert.equal(en.isoLanguageCode, 'en');

    const hi = selectElevenLabsModelForText({ text: 'नमस्ते, मैं विज़न हूँ।' });
    assert.equal(hi.modelId, DEFAULT_ELEVENLABS_FAST_MODEL);
    assert.equal(hi.isoLanguageCode, 'hi');

    const hinglish = selectElevenLabsModelForText({ text: 'आज हम TypeScript API चेक करेंगे।' });
    assert.equal(hinglish.modelId, DEFAULT_ELEVENLABS_FAST_MODEL);

    const ur = selectElevenLabsModelForText({ text: 'السلام علیکم، میں ویژن ہوں۔' });
    assert.equal(ur.modelId, DEFAULT_ELEVENLABS_MULTILINGUAL_MODEL);
    assert.equal(ur.isoLanguageCode, 'ur');

    const asText = selectElevenLabsModelForText({ text: 'নমস্কাৰ, মই ভিজন।' });
    assert.equal(asText.modelId, DEFAULT_ELEVENLABS_MULTILINGUAL_MODEL);
    assert.equal(asText.isoLanguageCode, 'as');
  });

  it('keeps the exact same sanitized voice_id across all 22 brains', () => {
    const lockedVoice = sanitizeElevenLabsVoiceId('JBFqnCBsd6RMkjVDRZzb');
    assert.equal(lockedVoice, 'JBFqnCBsd6RMkjVDRZzb');
    // Injection characters are rejected back to safe default
    const rejected = sanitizeElevenLabsVoiceId('../evil/path?x=1');
    assert.match(rejected, /^[a-zA-Z0-9_-]{4,64}$/);
  });

  it('redacts sk_ keys and xi-api-key headers from error messages', () => {
    const leaked = 'Upstream failed with xi-api-key: sk_live_1234567890abcdef';
    const safe = sanitizeElevenLabsError(leaked);
    assert.ok(!safe.includes('sk_live_1234567890abcdef'));
  });
});

describe('ElevenLabs credential vault masking & encryption', () => {
  const vault = new EncryptedFileCredentialVault();
  const testScope = 'test_elevenlabs_scope_unit';

  after(() => {
    vault.removeSecret(testScope, 'elevenlabs');
  });

  it('encrypts, masks without leaking plaintext, and deletes cleanly', () => {
    const fakeKey = 'sk_test_998877665544332211aabbcc';
    const mask = maskSecretKey(fakeKey);
    assert.ok(mask.startsWith('sk_'));
    assert.ok(!mask.includes('998877665544'));

    const saved = vault.setSecret(testScope, 'elevenlabs', fakeKey);
    assert.equal(saved.configured, true);
    assert.equal(saved.maskedKey, mask);
    assert.equal(vault.getSecret(testScope, 'elevenlabs'), fakeKey);

    const removed = vault.removeSecret(testScope, 'elevenlabs');
    assert.equal(removed, true);
    assert.equal(vault.getVaultOnlySecret(testScope, 'elevenlabs'), null);
  });
});

describe('ElevenLabs streaming TTS client (loopback mock HTTP server)', () => {
  let mockServer: http.Server;
  let baseUrl = '';
  let lastRequestBody: Record<string, unknown> | null = null;
  let lastRequestPath = '';
  let rejectPcmWith403 = false;

  before(async () => {
    mockServer = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const key = req.headers['xi-api-key'];
      if (key !== 'sk_mock_valid_key') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: { message: 'Invalid API key' } }));
        return;
      }

      if (url.pathname === '/user') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            subscription: { tier: 'creator', character_count: 1200, character_limit: 100000 },
          }),
        );
        return;
      }

      if (url.pathname.includes('/stream')) {
        lastRequestPath = req.url ?? '';
        let body = '';
        req.on('data', (c) => {
          body += c;
        });
        req.on('end', () => {
          lastRequestBody = JSON.parse(body || '{}') as Record<string, unknown>;
          const fmt = url.searchParams.get('output_format');
          if (rejectPcmWith403 && fmt === 'pcm_24000') {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ detail: 'pcm_24000 format requires higher tier' }));
            return;
          }
          res.writeHead(200, {
            'Content-Type': fmt === 'pcm_24000' ? 'application/octet-stream' : 'audio/mpeg',
          });
          // Send 2 progressive chunks
          res.write(Buffer.alloc(4800, 1));
          setTimeout(() => {
            if (!res.writableEnded) {
              res.write(Buffer.alloc(4800, 2));
              res.end();
            }
          }, 15);
        });
        return;
      }

      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const addr = mockServer.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  });

  it('verifies valid and invalid API keys accurately', async () => {
    const ok = await verifyElevenLabsKey('sk_mock_valid_key', { baseUrl });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.tier, 'creator');
      assert.equal(ok.characterLimit, 100000);
    }

    const bad = await verifyElevenLabsKey('sk_wrong_key', { baseUrl });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.status, 401);
  });

  it('streams pcm_24000 chunks with model routing and records real TTFB', async () => {
    rejectPcmWith403 = false;
    const res = await streamElevenLabsTts({
      apiKey: 'sk_mock_valid_key',
      text: 'All systems nominal.',
      voiceId: 'JBFqnCBsd6RMkjVDRZzb',
      baseUrl,
    });
    assert.equal(res.outputFormat, 'pcm_24000');
    assert.equal(res.modelId, DEFAULT_ELEVENLABS_FAST_MODEL);
    assert.equal(lastRequestBody?.model_id, DEFAULT_ELEVENLABS_FAST_MODEL);
    assert.ok(lastRequestPath.includes('JBFqnCBsd6RMkjVDRZzb'));
    assert.ok(res.ttfbMs >= 0);

    const reader = res.stream.getReader();
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
    }
    assert.equal(total, 9600);
  });

  it('falls back transparently from pcm_24000 to mp3_44100_128 when PCM tier is rejected', async () => {
    rejectPcmWith403 = true;
    const res = await streamElevenLabsTts({
      apiKey: 'sk_mock_valid_key',
      text: 'السلام علیکم',
      voiceId: 'JBFqnCBsd6RMkjVDRZzb',
      baseUrl,
    });
    assert.equal(res.outputFormat, 'mp3_44100_128');
    assert.equal(res.modelId, DEFAULT_ELEVENLABS_MULTILINGUAL_MODEL);
    assert.equal(lastRequestBody?.model_id, DEFAULT_ELEVENLABS_MULTILINGUAL_MODEL);
    await res.stream.cancel();
    rejectPcmWith403 = false;
  });

  it('enforces exact fallback order ElevenLabs -> Kokoro -> Piper -> Browser', async () => {
    const mockWav = Buffer.from('RIFFtest');

    // Case 1: ElevenLabs fails -> Kokoro succeeds
    const kRes = await synthesizeWithFallback({
      text: 'Hello Vision',
      adapters: {
        streamElevenLabs: async () => {
          throw new Error('429 rate limited');
        },
        synthKokoro: async () => ({
          wav: mockWav,
          sampleRate: 24000,
          synthMs: 42,
          audioDurationMs: 500,
          rtf: 0.08,
          profileId: 'jarvis_core',
          styleUsed: 'neutral',
          detectedLang: 'en-GB',
        }),
      },
    });
    assert.equal(kRes.engine, 'kokoro');
    assert.equal(kRes.fallbackUsed, true);
    assert.deepEqual(kRes.attempted, ['elevenlabs', 'kokoro']);
    assert.match(kRes.fallbackReason ?? '', /429/);

    // Case 2: ElevenLabs + Kokoro fail -> Piper succeeds
    const pRes = await synthesizeWithFallback({
      text: 'Hello Vision',
      adapters: {
        streamElevenLabs: async () => {
          throw new Error('offline');
        },
        synthKokoro: async () => {
          throw new Error('kokoro missing');
        },
        synthPiper: async () => ({
          wav: mockWav,
          sampleRate: 22050,
          synthMs: 30,
          audioDurationMs: 450,
          rtf: 0.06,
          profileId: 'jarvis_core',
          styleUsed: 'neutral',
          detectedLang: 'en-GB',
        }),
      },
    });
    assert.equal(pRes.engine, 'piper');
    assert.deepEqual(pRes.attempted, ['elevenlabs', 'kokoro', 'piper']);

    // Case 3: All fail -> Browser TTS signal
    const bRes = await synthesizeWithFallback({
      text: 'Hello Vision',
      adapters: {
        streamElevenLabs: async () => {
          throw new Error('offline');
        },
        synthKokoro: async () => {
          throw new Error('kokoro missing');
        },
        synthPiper: async () => {
          throw new Error('piper missing');
        },
      },
    });
    assert.equal(bRes.engine, 'browser');
    assert.equal(bRes.outputFormat, 'browser_signal');
    assert.deepEqual(bRes.attempted, ['elevenlabs', 'kokoro', 'piper', 'browser']);
  });

  it('aborts barge-in immediately (<150 ms) without falling back', async () => {
    const controller = new AbortController();
    let kokoroCalled = false;
    const t0 = performance.now();
    const promise = synthesizeWithFallback({
      text: 'Interrupt me immediately.',
      abortSignal: controller.signal,
      adapters: {
        streamElevenLabs: async () => {
          controller.abort();
          throw new DOMException('aborted', 'AbortError');
        },
        synthKokoro: async () => {
          kokoroCalled = true;
          throw new Error('should never run');
        },
      },
    });
    await assert.rejects(promise, (err: Error) => err.name === 'AbortError');
    const elapsed = performance.now() - t0;
    assert.equal(kokoroCalled, false);
    assert.ok(elapsed < 150, `Expected <150ms barge-in abort, got ${elapsed}ms`);
  });
});

describe('Multilingual wake word, sentence chunker, and SQLite settings persistence', () => {
  it('detects "Vision" / "Hey Vision" in EN, HI, UR, and AS scripts', () => {
    assert.equal(detectWakeWord('Hey Vision what time is it').detected, true);
    assert.equal(detectWakeWord('hey vision open settings').trailingCommand, 'open settings');
    assert.equal(detectWakeWord('हे विज़न समय बताओ').detected, true);
    assert.equal(detectWakeWord('ویژن آج کیا تاریخ ہے').detected, true);
    assert.equal(detectWakeWord('ভিজন সময় কিমান').detected, true);
    assert.equal(detectSleepCommand('goodbye vision').matched, true);
    assert.equal(detectSpokenLanguage('السلام علیکم', 'auto', true).code, 'ur-PK');
    assert.equal(detectSpokenLanguage('নমস্কাৰ বন্ধু', 'auto', true).code, 'as-IN');
  });

  it('splits streaming sentences on EN, HI (।), and UR (۔) boundaries', () => {
    const chunker = new SentenceChunker();
    const out1 = chunker.push('First sentence. Second');
    assert.deepEqual(out1, ['First sentence.']);
    const out2 = chunker.push(' one। اور اردو جملہ۔ ');
    assert.equal(out2.length, 2);
    assert.equal(chunker.flush(), null);
  });

  it('persists voice settings in SQLite across schema flag resets', () => {
    const scope = 'test_voice_settings_unit';
    const saved = saveVoiceSettings(scope, {
      elevenLabsVoiceId: 'CustomVoiceId123',
      vadEndWindowMs: 340,
      language: 'ur-PK',
      whisperModel: 'small',
    });
    assert.equal(saved.elevenLabsVoiceId, 'CustomVoiceId123');
    assert.equal(saved.vadEndWindowMs, 340);

    resetVoiceSettingsSchemaFlag();
    const reloaded = loadVoiceSettings(scope);
    assert.equal(reloaded.elevenLabsVoiceId, 'CustomVoiceId123');
    assert.equal(reloaded.vadEndWindowMs, 340);
    assert.equal(reloaded.language, 'ur-PK');
    assert.equal(reloaded.whisperModel, 'small');
  });

  it('authenticates /ws/audio-engine strictly with timing-safe token check', async () => {
    process.env.JARVIS_AUDIO_ENGINE_TOKEN = 'test-audio-bridge-token-1234567890';
    assert.equal(verifyAudioEngineToken('test-audio-bridge-token-1234567890'), true);
    assert.equal(verifyAudioEngineToken('wrong-token'), false);
    assert.equal(verifyAudioEngineToken(''), false);

    const server = http.createServer();
    attachAudioEngineBridge(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    // 1. Reject bad token with 401
    await new Promise<void>((resolve) => {
      const badWs = new WebSocket(`ws://127.0.0.1:${port}/ws/audio-engine?token=invalid`);
      badWs.on('unexpected-response', (_req, res) => {
        assert.equal(res.statusCode, 401);
        resolve();
      });
      badWs.on('error', () => resolve());
    });

    // 2. Accept valid token and forward audio_ready + wake_detected events
    const seen: string[] = [];
    const unsub = subscribeAudioEngineEvents((e) => seen.push(e.type));
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/audio-engine`, {
      headers: { 'x-vision-audio-token': 'test-audio-bridge-token-1234567890' },
    });
    await new Promise<void>((resolve, reject) => {
      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            event: 'audio_ready',
            device: 'cpu',
            vadEngine: 'silero-vad-onnx',
            wakeEngine: 'whisper-keyword-gate',
            sttReady: true,
          }),
        );
        ws.send(JSON.stringify({ event: 'wake_detected', phrase: 'vision' }));
        setTimeout(resolve, 60);
      });
      ws.on('error', reject);
    });

    assert.equal(getLocalAudioEngineStatus().connected, true);
    assert.equal(getLocalAudioEngineStatus().vadEngine, 'silero-vad-onnx');
    assert.ok(seen.includes('audio_ready'));
    assert.ok(seen.includes('wake_detected'));

    unsub();
    ws.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});

// Keep BargeInController tested in this suite as well
describe('BargeInController stop latency', () => {
  it('clears queued sentences and stops playback well under 150 ms', () => {
    const ctrl = new BargeInController();
    let stopped = false;
    ctrl.registerPlayback(() => {
      stopped = true;
    });
    ctrl.enqueueSentence('Sentence 1.');
    ctrl.enqueueSentence('Sentence 2.');
    const report = ctrl.triggerBargeIn();
    assert.equal(stopped, true);
    assert.equal(report.flushedSentences, 2);
    assert.ok(report.stoppedInMs < 150);
  });
});
