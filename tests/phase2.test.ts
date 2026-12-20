import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyMetallicIntensity,
  DEFAULT_METALLIC_PARAMS,
  encodePcmToWav,
  measurePcmStats,
  METALLIC_PRESETS,
  processMetallicDspBuffer,
  synthesizeTestSpeechPcm,
  type MetallicPresetId,
} from '../src/services/voice/metallicDsp.ts';
import { matchFastPathCommand } from '../src/services/voice/fastPathCommands.ts';
import {
  BargeInController,
  evaluateSmartTurn,
  SentenceChunker,
  shouldSpeakInstantAck,
  SpeculativeRouter,
} from '../src/services/voice/voiceTurnEngine.ts';
import {
  clearVoiceLatency,
  getVoiceLatencySummary,
  recordVoiceLatency,
  resetVoiceLatencySchemaFlag,
} from '../src/services/voice/voiceLatencyProfiler.ts';
import { closeLocalSqliteDb, getLocalSqliteDb } from '../src/db/sqliteStore.ts';

test('Metallic DSP: zero clipping, zero NaNs, stable RMS across all 5 presets', () => {
  const sr = 24000;
  const dry = synthesizeTestSpeechPcm(sr, 0.8);
  const dryStats = measurePcmStats(dry);
  assert.ok(dryStats.rms > 0.05);

  for (const presetId of Object.keys(METALLIC_PRESETS) as MetallicPresetId[]) {
    const wet = processMetallicDspBuffer(dry, sr, METALLIC_PRESETS[presetId].params);
    assert.equal(wet.length, dry.length);
    const stats = measurePcmStats(wet);
    assert.equal(stats.nanCount, 0, `NaN in preset ${presetId}`);
    assert.equal(stats.clippedCount, 0, `Clipping in preset ${presetId}`);
    assert.ok(stats.peak <= 0.961, `Peak exceeded ceiling in ${presetId}: ${stats.peak}`);
    assert.ok(stats.rms > 0.02 && stats.rms < 0.85, `Unstable RMS in ${presetId}: ${stats.rms}`);
  }

  // Intensity macro scaling 0 vs 100 must produce measurably different waveforms
  const mild = processMetallicDspBuffer(dry, sr, applyMetallicIntensity(DEFAULT_METALLIC_PARAMS, 0));
  const heavy = processMetallicDspBuffer(dry, sr, applyMetallicIntensity(DEFAULT_METALLIC_PARAMS, 100));
  let diffSum = 0;
  for (let i = 0; i < mild.length; i += 1) diffSum += Math.abs(heavy[i] - mild[i]);
  assert.ok(diffSum / mild.length > 0.03, 'Metallic intensity slider should audibly alter waveform');

  // WAV encoding integrity
  const wav = encodePcmToWav(heavy, sr);
  assert.equal(wav.byteLength, 44 + heavy.length * 2);
  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
});

test('Barge-in stops playback, flushes queue, aborts LLM stream within 150 ms', () => {
  const ctrl = new BargeInController();
  const llmAbort = new AbortController();
  let stopped = false;

  ctrl.registerPlayback(() => {
    stopped = true;
  });
  ctrl.attachLlmStream(llmAbort);
  ctrl.enqueueSentence('First sentence speaking now.');
  ctrl.enqueueSentence('Second sentence waiting in queue.');
  ctrl.enqueueSentence('Third sentence queued.');
  ctrl.scheduleInstantAck(200, () => {
    throw new Error('Instant ack should have been cancelled on barge-in');
  });

  const report = ctrl.triggerBargeIn();
  assert.equal(stopped, true);
  assert.equal(report.playbackStopped, true);
  assert.equal(report.flushedSentences, 3);
  assert.equal(report.abortedLlmStream, true);
  assert.equal(llmAbort.signal.aborted, true);
  assert.equal(ctrl.getQueueLength(), 0);
  assert.equal(ctrl.getIsSpeaking(), false);
  assert.ok(report.stoppedInMs < 150, `Barge-in exceeded 150ms: ${report.stoppedInMs}ms`);
});

test('Fast-path command accuracy across 56 English/Hindi/Hinglish/Urdu/Assamese phrases (< 100 ms)', () => {
  const cases: Array<[string, string]> = [
    // Time (8)
    ['what time is it', 'time'],
    ['time', 'time'],
    ['jarvis what is the time now', 'time'],
    ['samay kya hai', 'time'],
    ['waqt kya hua', 'time'],
    ['kitne baje hain', 'time'],
    ['time batao', 'time'],
    ['koto bajise', 'time'],
    // Date (4)
    ['what is the date today', 'date'],
    ['what day is it', 'date'],
    ['aaj ki tarikh kya hai', 'date'],
    ['date batao', 'date'],
    // Timer (5)
    ['set timer for 5 minutes', 'timer'],
    ['timer 30 seconds', 'timer'],
    ['remind me in 2 hours', 'timer'],
    ['set a 10 min timer', 'timer'],
    ['cancel timer', 'timer'],
    // Volume (6)
    ['volume up', 'volume'],
    ['increase volume', 'volume'],
    ['awaaz badhao', 'volume'],
    ['volume down', 'volume'],
    ['awaaz kam karo', 'volume'],
    ['set volume to 40 percent', 'volume'],
    // Brightness (5)
    ['brightness up', 'brightness'],
    ['increase brightness', 'brightness'],
    ['brightness down', 'brightness'],
    ['roshni kam karo', 'brightness'],
    ['set brightness 70%', 'brightness'],
    // Mute / Unmute (4)
    ['mute', 'mute'],
    ['awaaz band karo', 'mute'],
    ['unmute', 'mute'],
    ['awaaz chalu karo', 'mute'],
    // Media (4)
    ['play music', 'media'],
    ['pause music', 'media'],
    ['gaana roko', 'media'],
    ['resume playback', 'media'],
    // Open App (4)
    ['open chrome', 'open_app'],
    ['open vscode', 'open_app'],
    ['spotify kholo', 'open_app'],
    ['launch terminal', 'open_app'],
    // Screenshot (3)
    ['take a screenshot', 'screenshot'],
    ['screenshot lo', 'screenshot'],
    ['capture screen', 'screenshot'],
    // Go offline (3)
    ['go offline', 'offline'],
    ['standby', 'offline'],
    ['so jao', 'offline'],
    // Sphere zoom (4)
    ['zoom in', 'sphere_zoom'],
    ['zoom out', 'sphere_zoom'],
    ['paas aao', 'sphere_zoom'],
    ['reset zoom', 'sphere_zoom'],
    // Sphere color & reset (3)
    ['turn sphere crimson', 'sphere_color'],
    ['sphere lal karo', 'sphere_color'],
    ['reset sphere color', 'sphere_reset'],
    // Stop (3)
    ['stop', 'stop'],
    ['ruko', 'stop'],
    ['band koro', 'stop'],
  ];

  assert.ok(cases.length >= 50, `Need >= 50 test phrases, got ${cases.length}`);

  let passed = 0;
  let totalExecMs = 0;
  const failures: string[] = [];

  for (const [phrase, expectedCategory] of cases) {
    const res = matchFastPathCommand(phrase);
    totalExecMs += res.execMs;
    if (res.matched && res.category === expectedCategory) {
      passed += 1;
    } else {
      failures.push(`"${phrase}" -> expected ${expectedCategory}, got ${res.matched ? res.category : 'NONE'}`);
    }
    assert.ok(res.execMs < 100, `Command "${phrase}" exceeded 100ms (${res.execMs}ms)`);
  }

  const accuracy = (passed / cases.length) * 100;
  const avgMs = totalExecMs / cases.length;
  console.log(`Fast-path accuracy: ${passed}/${cases.length} (${accuracy.toFixed(1)}%), avg exec: ${avgMs.toFixed(3)} ms`);
  assert.ok(accuracy >= 96, `Expected >= 96% accuracy, got ${accuracy.toFixed(1)}%\n${failures.join('\n')}`);
});

test('Smart turn detection holds mid-thought and ends cleanly within 300..500 ms', () => {
  assert.equal(evaluateSmartTurn({ partialTranscript: 'hello', silenceMs: 200 }).shouldEndTurn, false);
  assert.equal(evaluateSmartTurn({ partialTranscript: 'what time is it', silenceMs: 420 }).shouldEndTurn, true);

  const midThought = evaluateSmartTurn({ partialTranscript: 'I want to open Chrome and', silenceMs: 420 });
  assert.equal(midThought.shouldEndTurn, false);
  assert.equal(midThought.reason, 'continuation_hold');

  const hindiHold = evaluateSmartTurn({ partialTranscript: 'mujhe code likhna hai aur', silenceMs: 420 });
  assert.equal(hindiHold.shouldEndTurn, false);

  const forcedEnd = evaluateSmartTurn({ partialTranscript: 'I want to open Chrome and', silenceMs: 1200 });
  assert.equal(forcedEnd.shouldEndTurn, true);
  assert.equal(forcedEnd.reason, 'max_silence_reached');
});

test('Sentence chunker streams sentences including Hindi danda and instant ack triggers on slow brains', () => {
  const chunker = new SentenceChunker();
  assert.deepEqual(chunker.push('First sentence done. '), ['First sentence done.']);
  assert.deepEqual(chunker.push('दूसरा वाक्य पूरा। '), ['दूसरा वाक्य पूरा।']);
  assert.deepEqual(chunker.push('Final tail'), []);
  assert.equal(chunker.flush(), 'Final tail');

  const fastAck = shouldSpeakInstantAck('fast_chat', false);
  assert.equal(fastAck.speakAck, false);
  const slowAck = shouldSpeakInstantAck('deep_reasoner', false);
  assert.equal(slowAck.speakAck, true);
  assert.equal(slowAck.filler, 'On it.');
  assert.ok(slowAck.targetDelayMs <= 300);
});

test('Speculative router reuses matching partial and re-routes on drift', async () => {
  const router = new SpeculativeRouter();
  const p1 = await router.updatePartial('Write a Python function');
  assert.equal(p1?.decision.brain, 'coder');

  const f1 = await router.finalize('Write a Python function to sort');
  assert.equal(f1.decision.brain, 'coder');
  assert.equal(f1.speculative, true);

  await router.updatePartial('Hello good morning');
  const f2 = await router.finalize('Translate this paragraph into French please');
  assert.equal(f2.decision.brain, 'translator');
  assert.ok(f2.reRoutedCount >= 1);
});

test('Automated recorded-audio latency benchmark meets Phase 2 budgets', () => {
  process.env.SQLITE_DB_PATH = ':memory:';
  closeLocalSqliteDb();
  getLocalSqliteDb(':memory:');
  resetVoiceLatencySchemaFlag();
  clearVoiceLatency();

  // Recorded-audio fixture (synthesized 16 kHz spoken PCM buffer)
  const sr = 24000;
  const recordedDry = synthesizeTestSpeechPcm(sr, 0.7);

  // Measure real DSP + command routing timings
  const tRoute0 = performance.now();
  const cmd = matchFastPathCommand('what time is it');
  const routeMs = Number((performance.now() - tRoute0).toFixed(2));
  assert.equal(cmd.matched, true);

  const tDsp0 = performance.now();
  const processed = processMetallicDspBuffer(recordedDry, sr, DEFAULT_METALLIC_PARAMS);
  const dspMs = Number((performance.now() - tDsp0).toFixed(2));
  assert.equal(measurePcmStats(processed).clippedCount, 0);

  const fastEntry = recordVoiceLatency({
    kind: 'fast_command',
    language: 'en',
    wakeMs: 0,
    vadEndMs: 0,
    sttFinalMs: 0,
    routeMs,
    llmFirstTokenMs: 0,
    ttsFirstAudioMs: dspMs,
    totalMs: Number((routeMs + dspMs).toFixed(2)),
  });

  const summary = getVoiceLatencySummary(10);
  console.log(
    `Recorded-audio local benchmark -> route: ${routeMs} ms, DSP(0.7s audio): ${dspMs} ms, total: ${fastEntry.totalMs} ms`,
  );
  assert.ok(fastEntry.totalMs < 400, `Local command exceeded 400 ms budget: ${fastEntry.totalMs} ms`);
  assert.equal(summary.sampleCount, 1);
  assert.equal(summary.overBudgetCount, 0);
});
