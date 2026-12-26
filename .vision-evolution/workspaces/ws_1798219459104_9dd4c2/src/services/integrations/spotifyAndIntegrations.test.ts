import assert from 'node:assert/strict';
import test from 'node:test';
import { credentialVault, maskSecretKey } from '../credentialStore.ts';
import {
  clearSpotifyTokenRecord,
  consumeSpotifyOAuthState,
  createSpotifyAuthorizationSession,
  getSpotifyTokenRecord,
  getValidSpotifyAccessToken,
  saveSpotifyTokenRecord,
} from './spotifyService.ts';
import {
  discoverIntegration,
  getIntegrationActivity,
  isBlockedIpAddress,
  logIntegrationActivity,
  validateExternalBaseUrl,
} from './integrationManager.ts';

const SCOPE_A = 'user_test_spotify_a_isolated';
const SCOPE_B = 'user_test_spotify_b_isolated';

test('maskSecretKey strictly masks alphanumeric secrets and never returns plaintext', () => {
  const sample = 'abcdef1234567890SECRET';
  const masked = maskSecretKey(sample);
  assert.notEqual(masked, sample);
  assert.ok(masked.includes('•'), `expected bullets in masked secret: ${masked}`);
  assert.ok(!masked.includes('abcdef1234567890'), 'should hide secret prefix');

  const shortSecret = 'abcd1234ef';
  const shortMasked = maskSecretKey(shortSecret);
  assert.notEqual(shortMasked, shortSecret);
  assert.ok(shortMasked.includes('•'));
});

test('Spotify OAuth state is single-use, nonce-bound, and rejects replay or bad cookie', () => {
  credentialVault.setSecret(SCOPE_A, 'spotify_client_id', '1234567890abcdef1234567890abcdef');
  credentialVault.setSecret(SCOPE_A, 'spotify_client_secret', 'fedcba0987654321fedcba0987654321');
  try {
    const session = createSpotifyAuthorizationSession(SCOPE_A, 'https://example.test/auth/callback');
    assert.equal(session.ok, true);
    if (!session.ok) return;

    assert.ok(session.authUrl.startsWith('https://accounts.spotify.com/authorize'));
    assert.ok(session.authUrl.includes('redirect_uri=https%3A%2F%2Fexample.test%2Fauth%2Fcallback'));

    // Wrong cookie nonce consumes state and fails closed
    const bad = consumeSpotifyOAuthState(session.state, 'wrong-nonce');
    assert.equal(bad.ok, false);

    // Replay of same state fails
    const replay = consumeSpotifyOAuthState(session.state, session.nonce);
    assert.equal(replay.ok, false);

    // Fresh session succeeds once, fails on replay
    const session2 = createSpotifyAuthorizationSession(SCOPE_A, 'https://example.test/auth/callback');
    assert.equal(session2.ok, true);
    if (!session2.ok) return;
    const ok = consumeSpotifyOAuthState(session2.state, session2.nonce);
    assert.equal(ok.ok, true);
    if (ok.ok) assert.equal(ok.entry.scopeKey, SCOPE_A);
    const replay2 = consumeSpotifyOAuthState(session2.state, session2.nonce);
    assert.equal(replay2.ok, false);
  } finally {
    credentialVault.removeSecret(SCOPE_A, 'spotify_client_id');
    credentialVault.removeSecret(SCOPE_A, 'spotify_client_secret');
  }
});

test('Spotify tokens isolate across users, auto-refresh, mark invalid_grant, and clear on disconnect', async () => {
  const prevEnvRefresh = process.env.SPOTIFY_REFRESH_TOKEN;
  process.env.SPOTIFY_REFRESH_TOKEN = 'env_shared_refresh_token_should_not_leak';
  credentialVault.setSecret(SCOPE_A, 'spotify_client_id', '1234567890abcdef1234567890abcdef');
  credentialVault.setSecret(SCOPE_A, 'spotify_client_secret', 'fedcba0987654321fedcba0987654321');
  try {
    // Non-local scope must NEVER inherit shared env spotify_refresh_token
    assert.equal(credentialVault.getSecret(SCOPE_B, 'spotify_refresh_token'), null);

    saveSpotifyTokenRecord(SCOPE_A, {
      accessToken: 'expired-token',
      refreshToken: 'valid-refresh-token',
      expiresAtMs: Date.now() - 5000,
      scope: 'user-read-private',
      tokenType: 'Bearer',
      connectedAt: new Date().toISOString(),
      lastRefreshedAt: new Date(0).toISOString(),
      reauthRequired: false,
      lastError: null,
      account: {
        id: 'user-a',
        displayName: 'User A',
        email: null,
        product: 'premium',
        country: 'IN',
        uri: null,
        externalUrl: null,
      },
    });

    // User B cannot see User A's token
    assert.equal(getSpotifyTokenRecord(SCOPE_B), null);

    // Auto-refresh succeeds
    const refreshed = await getValidSpotifyAccessToken(SCOPE_A, {
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ access_token: 'new-access-token', expires_in: 3600 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    });
    assert.equal(refreshed.ok, true);
    if (refreshed.ok) assert.equal(refreshed.accessToken, 'new-access-token');

    // invalid_grant marks reauthRequired and clears tokens
    const revoked = await getValidSpotifyAccessToken(SCOPE_A, {
      forceRefresh: true,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({ error: 'invalid_grant', error_description: 'Refresh token revoked' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    });
    assert.equal(revoked.ok, false);
    if (!revoked.ok) assert.equal(revoked.reauthRequired, true);
    assert.equal(getSpotifyTokenRecord(SCOPE_A)?.reauthRequired, true);

    // Disconnect removes token record completely
    clearSpotifyTokenRecord(SCOPE_A);
    assert.equal(getSpotifyTokenRecord(SCOPE_A), null);
  } finally {
    if (prevEnvRefresh === undefined) delete process.env.SPOTIFY_REFRESH_TOKEN;
    else process.env.SPOTIFY_REFRESH_TOKEN = prevEnvRefresh;
    clearSpotifyTokenRecord(SCOPE_A);
    credentialVault.removeSecret(SCOPE_A, 'spotify_client_id');
    credentialVault.removeSecret(SCOPE_A, 'spotify_client_secret');
  }
});

test('Custom integration URL validation blocks loopback, private IPs, metadata, and bad schemes', async () => {
  assert.equal(isBlockedIpAddress('127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('10.0.0.5'), true);
  assert.equal(isBlockedIpAddress('172.16.0.1'), true);
  assert.equal(isBlockedIpAddress('192.168.1.10'), true);
  assert.equal(isBlockedIpAddress('169.254.169.254'), true);
  assert.equal(isBlockedIpAddress('::1'), true);
  assert.equal(isBlockedIpAddress('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('8.8.8.8'), false);

  for (const bad of [
    'http://127.0.0.1:8080',
    'http://localhost:3000',
    'http://169.254.169.254/latest/meta-data',
    'http://192.168.0.1',
    'ftp://example.com',
    'https://user:pass@example.com',
  ]) {
    const res = await validateExternalBaseUrl(bad, { resolveDns: false });
    assert.equal(res.ok, false, `expected blocked URL: ${bad}`);
  }

  const good = await validateExternalBaseUrl('https://api.example.com/', { resolveDns: false });
  assert.equal(good.ok, true);
});

test('Integration discovery matches known adapters and activity log redacts secrets', () => {
  const spotify = discoverIntegration('spotify');
  assert.ok(spotify.matched.some((m) => m.service === 'Spotify'));
  assert.equal(spotify.requiresUserAuthorization, true);

  const unknown = discoverIntegration('some-obscure-service-xyz');
  assert.equal(unknown.matched.length, 0);

  logIntegrationActivity(SCOPE_A, {
    service: 'test_svc',
    action: 'probe',
    status: 'error',
    summary: 'Failed with Bearer supersecrettoken123456 and sk-1234567890abcdef',
  });
  const logs = getIntegrationActivity(SCOPE_A, 5);
  assert.ok(logs.length >= 1);
  assert.ok(!logs[0].summary.includes('supersecrettoken123456'));
  assert.ok(!logs[0].summary.includes('sk-1234567890abcdef'));
  assert.ok(logs[0].summary.includes('[redacted'));
});
