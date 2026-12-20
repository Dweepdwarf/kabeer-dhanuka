import type {
  PerformanceTelemetrySnapshot,
  PipelineTimingMetrics,
} from '../../types/multiBrain.ts';

const MAX_TELEMETRY_SAMPLES = 80;

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((a, b) => a + b, 0);
  return Math.round((sum / values.length) * 10) / 10;
}

class PerformanceTelemetryStore {
  private samples: PipelineTimingMetrics[] = [];
  private seq = 1;

  record(entry: Omit<PipelineTimingMetrics, 'turnId' | 'recordedAtIso'>): PipelineTimingMetrics {
    const full: PipelineTimingMetrics = {
      ...entry,
      turnId: `perf_${this.seq++}`,
      recordedAtIso: new Date().toISOString(),
    };
    this.samples.unshift(full);
    if (this.samples.length > MAX_TELEMETRY_SAMPLES) {
      this.samples.length = MAX_TELEMETRY_SAMPLES;
    }
    return full;
  }

  clear(): void {
    this.samples = [];
  }

  getSnapshot(): PerformanceTelemetrySnapshot {
    const count = this.samples.length;
    const cacheHits = this.samples.filter((s) => s.cacheHit).length;
    const levelCounts: Record<'0' | '1' | '2' | '3', number> = {
      '0': 0,
      '1': 0,
      '2': 0,
      '3': 0,
    };
    for (const s of this.samples) {
      const k = String(s.thinkingLevel) as '0' | '1' | '2' | '3';
      levelCounts[k] = (levelCounts[k] ?? 0) + 1;
    }

    const ttfts = this.samples
      .map((s) => s.modelTtftMs)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);
    const tpsList = this.samples
      .map((s) => s.tokensPerSec)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
    const failoverDelays = this.samples
      .filter((s) => s.failoverDelayMs > 0)
      .map((s) => s.failoverDelayMs);
    const toolExecs = this.samples
      .filter((s) => s.toolExecMs > 0)
      .map((s) => s.toolExecMs);

    return {
      sampleCount: count,
      cacheHitCount: cacheHits,
      cacheHitRatePct: count > 0 ? Math.round((cacheHits / count) * 100) : null,
      avgIntentRecognitionMs: average(this.samples.map((s) => s.intentRecognitionMs)),
      avgContextPrepMs: average(this.samples.map((s) => s.contextPrepMs)),
      avgModelTtftMs: average(ttfts),
      avgTokensPerSec: average(tpsList),
      avgTotalResponseMs: average(this.samples.map((s) => s.totalResponseMs)),
      avgToolExecMs: average(toolExecs),
      avgFailoverDelayMs: average(failoverDelays),
      avgLocalProcessingMs: average(this.samples.map((s) => s.localProcessingMs)),
      avgNetworkModelMs: average(this.samples.map((s) => s.networkModelMs)),
      levelCounts,
      recentTurns: this.samples.slice(0, 12),
    };
  }
}

export const performanceTelemetry = new PerformanceTelemetryStore();
