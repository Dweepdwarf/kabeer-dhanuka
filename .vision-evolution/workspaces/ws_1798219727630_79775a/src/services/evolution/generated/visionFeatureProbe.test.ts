import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFeaturePulse, formatDurationCompact } from './visionFeatureProbe.ts';

test('formatDurationCompact handles seconds, minutes, hours, and negative input', () => {
  assert.equal(formatDurationCompact(-5), '0s');
  assert.equal(formatDurationCompact(42), '42s');
  assert.equal(formatDurationCompact(125), '2m 5s');
  assert.equal(formatDurationCompact(3723), '1h 2m 3s');
});

test('buildFeaturePulse classifies healthy and elevated memory accurately', () => {
  const healthy = buildFeaturePulse({ uptimeSeconds: 95, rssBytes: 200 * 1024 * 1024 });
  assert.equal(healthy.status, 'healthy');
  assert.equal(healthy.formattedUptime, '1m 35s');
  assert.equal(healthy.memoryUsedMb, 200);

  const elevated = buildFeaturePulse({ uptimeSeconds: 10, rssBytes: 2048 * 1024 * 1024 });
  assert.equal(elevated.status, 'elevated');
});
