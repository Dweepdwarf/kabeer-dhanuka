/**
 * Auto-developed by VISION Autonomous Evolution Engine.
 * Objective: Create a small new feature in your own application, test it, and show me the actual code changes.
 * Safe, pure, deterministic module created in an isolated workspace.
 */

export interface FeatureExecutionSummary {
  feature: string;
  uptimeSeconds: number;
  formattedUptime: string;
  memoryUsedMb: number;
  status: 'healthy' | 'elevated';
  checkedAtIso: string;
}

export function formatDurationCompact(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function buildFeaturePulse(input?: { uptimeSeconds?: number; rssBytes?: number }): FeatureExecutionSummary {
  const uptimeSeconds = input?.uptimeSeconds ?? process.uptime();
  const rssBytes = input?.rssBytes ?? process.memoryUsage().rss;
  const memoryUsedMb = Math.round((rssBytes / (1024 * 1024)) * 10) / 10;
  return {
    feature: 'visionFeatureProbe',
    uptimeSeconds: Math.floor(uptimeSeconds),
    formattedUptime: formatDurationCompact(uptimeSeconds),
    memoryUsedMb,
    status: memoryUsedMb > 1536 ? 'elevated' : 'healthy',
    checkedAtIso: new Date().toISOString(),
  };
}
