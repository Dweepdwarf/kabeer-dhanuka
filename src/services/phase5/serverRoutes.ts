/**
 * Phase 5 Express Routes — Mounted cleanly into server.ts.
 *
 * Includes:
 * - Official Meta / Instagram Graph API 3P OAuth (popup flow, APP_URL redirect_uri, SameSite=None cookie, Origin CSRF checks)
 * - Instagram DMs, Comments, Hide/Filter, Publish, Schedule, Insights, Local Drafts (all outbound ASK-tier gated)
 * - Unified "messages" tool (WhatsApp Business Cloud API, Telegram Bot API, Discord Bot API, Personal Assisted Mode)
 * - Google Maps travel time proxy & YouTube Data API proxy (keys stay server-side)
 * - Cross-App Workflow CRUD, dry-run simulator, and privacy-tagged audit log
 */

import crypto from 'node:crypto';
import type express from 'express';
import type { AuthRequest } from '../../middleware/auth.ts';
import { optionalAuth } from '../../middleware/auth.ts';
import { credentialVault, resolveScopeKey } from '../credentialStore.ts';
import {
  buildLocalInstagramDrafts,
  discoverLinkedInstagramAccount,
  fetchInstagramComments,
  fetchInstagramConversations,
  fetchInstagramInsights,
  fetchInstagramMedia,
  hideInstagramCommentConfirmed,
  publishInstagramMediaConfirmed,
  replyInstagramCommentConfirmed,
  sendInstagramDmConfirmed,
  summarizeInstagramActivityLocally,
} from './instagramService.ts';
import {
  buildPersonalAssistedHandoff,
  readDiscordMessages,
  readTelegramMessages,
  sendDiscordMessageConfirmed,
  sendTelegramMessageConfirmed,
  sendWhatsAppBusinessConfirmed,
  summarizeUnifiedMessages,
} from './messagingTool.ts';
import {
  consumeMetaOAuthState,
  createMetaOAuthState,
  deleteMetaSession,
  getAppUrl,
  getMetaRedirectUri,
  getMetaSession,
  isAllowedRequestOrigin,
  META_REQUIRED_SCOPES,
  META_SESSION_COOKIE_NAME,
  META_STATE_COOKIE_NAME,
  renderMetaOAuthCallbackHtml,
  saveMetaSession,
} from './metaOAuth.ts';
import { resolvePrivacyRoute, type Phase5DataClass } from './privacyRouter.ts';
import { fetchWithRateLimitBackoff } from './rateLimit.ts';
import { ConfirmationRequiredError } from './untrustedContentGuard.ts';
import {
  createWorkflow,
  deleteWorkflow,
  dryRunWorkflow,
  listPhase5Audit,
  listScheduledInstagramPosts,
  listWorkflows,
  logPhase5Audit,
  scheduleInstagramPost,
  type WorkflowActionSpec,
  type WorkflowPermissions,
  type WorkflowTriggerType,
} from './workflowEngine.ts';

function isHttpsRequest(req: express.Request): boolean {
  const proto = typeof req.headers['x-forwarded-proto'] === 'string'
    ? req.headers['x-forwarded-proto'].split(',')[0].trim().toLowerCase()
    : '';
  return req.secure || proto === 'https';
}

function buildCookieOptions(
  req: express.Request,
  cookiePath: string,
  extra?: { maxAge?: number },
): express.CookieOptions {
  const secure = isHttpsRequest(req);
  return {
    httpOnly: true,
    secure,
    sameSite: secure ? 'none' : 'lax',
    ...(secure ? { partitioned: true } : {}),
    path: cookiePath,
    ...extra,
  };
}

function scopeFromReq(req: AuthRequest): string {
  return resolveScopeKey(req.user?.uid ?? null);
}

function handlePhase5Error(res: express.Response, err: unknown): void {
  if (err instanceof ConfirmationRequiredError) {
    res.status(409).json({
      code: 'CONFIRMATION_REQUIRED',
      actionType: err.actionType,
      error: err.message,
      preview: err.preview,
    });
    return;
  }
  const message = err instanceof Error ? err.message : 'Phase 5 request failed.';
  res.status(500).json({ code: 'PHASE5_ERROR', error: message });
}

function requireSameOrigin(req: express.Request, res: express.Response): boolean {
  const origin = req.headers.origin;
  if (!origin) return true; // Non-browser / direct API test clients without Origin header
  if (!isAllowedRequestOrigin(origin)) {
    // Also allow exact same Host during local dev
    try {
      const originHost = new URL(origin).host;
      if (originHost === req.get('host')) return true;
    } catch {
      // fall through
    }
    res.status(403).json({ code: 'FORBIDDEN_ORIGIN', error: 'Forbidden request origin.' });
    return false;
  }
  return true;
}

export function mountPhase5Routes(app: express.Express): void {
  // -------------------------------------------------------------------------
  // 1. META / INSTAGRAM 3P OAUTH (Official Graph API)
  // -------------------------------------------------------------------------
  app.get('/api/phase5/meta/callback-info', (_req, res) => {
    res.json({
      ok: true,
      appUrl: getAppUrl(),
      redirectUri: getMetaRedirectUri(),
      scopes: META_REQUIRED_SCOPES,
      webhookMode: 'polling_default',
      webhookNote: 'Polling is enabled by default so no public tunnel is required. Optionally point a Meta webhook tunnel (e.g. cloudflared/ngrok) at /api/webhooks/instagram if you want real-time push.',
    });
  });

  app.get('/api/auth/meta/url', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = scopeFromReq(req);
    const appId = credentialVault.getSecret(scopeKey, 'meta_app_id');
    if (!appId) {
      res.status(400).json({
        code: 'MISSING_META_APP_ID',
        error: 'META_APP_ID is not configured. Add it in Settings → API Keys & Secrets.',
      });
      return;
    }
    const { state, nonce } = createMetaOAuthState(scopeKey);
    res.cookie(
      META_STATE_COOKIE_NAME,
      nonce,
      buildCookieOptions(req, '/auth/callback', { maxAge: 10 * 60 * 1000 }),
    );

    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: getMetaRedirectUri(),
      response_type: 'code',
      scope: META_REQUIRED_SCOPES.join(','),
      state,
    });
    res.json({
      ok: true,
      url: `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`,
    });
  });

  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = req.cookies?.[META_STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(META_STATE_COOKIE_NAME, buildCookieOptions(req, '/auth/callback'));

    const check = consumeMetaOAuthState(state, stateNonce);
    if (error || !code || !check.valid) {
      res
        .status(400)
        .type('html')
        .send(renderMetaOAuthCallbackHtml(false, error || 'Invalid or expired OAuth state.'));
      return;
    }

    try {
      const appId = credentialVault.getSecret(check.scopeKey, 'meta_app_id') || '';
      const appSecret = credentialVault.getSecret(check.scopeKey, 'meta_app_secret') || '';
      if (!appId || !appSecret) {
        throw new Error('META_APP_ID or META_APP_SECRET missing in server vault.');
      }

      const tokenUrl = new URL('https://graph.facebook.com/v21.0/oauth/access_token');
      tokenUrl.searchParams.set('client_id', appId);
      tokenUrl.searchParams.set('redirect_uri', getMetaRedirectUri());
      tokenUrl.searchParams.set('client_secret', appSecret);
      tokenUrl.searchParams.set('code', code);

      const tokenResp = await fetch(tokenUrl.toString());
      const tokenData = (await tokenResp.json().catch(() => ({}))) as {
        access_token?: string;
        error?: { message?: string };
      };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error?.message || 'Meta token exchange failed.');
      }

      const linked = await discoverLinkedInstagramAccount(tokenData.access_token).catch(() => null);
      const sessionId = crypto.randomBytes(32).toString('hex');
      saveMetaSession(sessionId, {
        accessToken: tokenData.access_token,
        pageId: linked?.pageId,
        pageName: linked?.pageName,
        pageAccessToken: linked?.pageAccessToken,
        igAccountId: linked?.igAccountId,
        igUsername: linked?.igUsername,
        connectedAtIso: new Date().toISOString(),
      });

      res.cookie(
        META_SESSION_COOKIE_NAME,
        sessionId,
        buildCookieOptions(req, '/', { maxAge: 7 * 24 * 60 * 60 * 1000 }),
      );
      logPhase5Audit(
        check.scopeKey,
        'instagram_connected',
        linked
          ? `Connected Instagram Business account @${linked.igUsername}`
          : 'Connected Meta account (no linked Instagram Business account found on Pages yet)',
      );
      res.type('html').send(renderMetaOAuthCallbackHtml(true));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Meta token exchange failed.';
      res.status(500).type('html').send(renderMetaOAuthCallbackHtml(false, msg));
    }
  });

  app.get('/api/auth/meta/status', (req, res) => {
    const sid = req.cookies?.[META_SESSION_COOKIE_NAME] as string | undefined;
    const session = getMetaSession(sid);
    res.json({
      ok: true,
      connected: Boolean(session),
      igAccountId: session?.igAccountId ?? null,
      igUsername: session?.igUsername ?? null,
      pageName: session?.pageName ?? null,
      connectedAtIso: session?.connectedAtIso ?? null,
      webhookMode: 'polling_default',
    });
  });

  app.post('/api/auth/meta/logout', (req, res) => {
    if (!requireSameOrigin(req, res)) return;
    const sid = req.cookies?.[META_SESSION_COOKIE_NAME] as string | undefined;
    deleteMetaSession(sid);
    res.clearCookie(META_SESSION_COOKIE_NAME, buildCookieOptions(req, '/'));
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // 2. INSTAGRAM GRAPH API ENDPOINTS (Polling + ASK-tier Confirm)
  // -------------------------------------------------------------------------
  app.get('/api/instagram/overview', async (req, res) => {
    const sid = req.cookies?.[META_SESSION_COOKIE_NAME] as string | undefined;
    const session = getMetaSession(sid);
    if (!session) {
      res.status(401).json({ code: 'INSTAGRAM_NOT_CONNECTED', error: 'Connect your Instagram Business account first.' });
      return;
    }
    if (!session.igAccountId || !session.pageId) {
      res.json({
        ok: true,
        linked: false,
        note: 'Meta login succeeded, but no Facebook Page with a linked Instagram Business/Creator account was found.',
        media: [],
        insights: [],
        dms: [],
      });
      return;
    }
    try {
      const token = session.pageAccessToken ?? session.accessToken;
      const [media, insights, dms] = await Promise.all([
        fetchInstagramMedia(session.igAccountId, token, 8).catch(() => []),
        fetchInstagramInsights(session.igAccountId, token).catch(() => []),
        fetchInstagramConversations(session.pageId, token).catch(() => []),
      ]);
      const summary = summarizeInstagramActivityLocally({ dms, media });
      res.json({
        ok: true,
        linked: true,
        igUsername: session.igUsername,
        media,
        insights,
        dms,
        summary,
        privacyBadge: 'Local only — stays on device',
      });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  app.get('/api/instagram/comments', async (req, res) => {
    const sid = req.cookies?.[META_SESSION_COOKIE_NAME] as string | undefined;
    const session = getMetaSession(sid);
    if (!session) {
      res.status(401).json({ error: 'Instagram not connected.' });
      return;
    }
    const mediaId = String(req.query.mediaId ?? '').trim();
    if (!mediaId) {
      res.status(400).json({ error: 'mediaId is required.' });
      return;
    }
    try {
      const comments = await fetchInstagramComments(mediaId, session.pageAccessToken ?? session.accessToken);
      res.json({ ok: true, comments, privacyBadge: 'Local only — stays on device' });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  app.post('/api/instagram/draft', (req, res) => {
    const body = req.body as { topic?: string; style?: string };
    res.json({
      ok: true,
      draft: buildLocalInstagramDrafts({ topic: body.topic ?? '', style: body.style }),
      privacyBadge: 'Local only — stays on device',
    });
  });

  app.post('/api/instagram/reply-comment', optionalAuth, async (req: AuthRequest, res) => {
    if (!requireSameOrigin(req, res)) return;
    const sid = req.cookies?.[META_SESSION_COOKIE_NAME] as string | undefined;
    const session = getMetaSession(sid);
    if (!session) {
      res.status(401).json({ error: 'Instagram not connected.' });
      return;
    }
    const body = req.body as { commentId?: string; message?: string; confirmed?: boolean; previewShown?: boolean };
    try {
      const out = await replyInstagramCommentConfirmed(
        String(body.commentId ?? ''),
        String(body.message ?? ''),
        session.pageAccessToken ?? session.accessToken,
        { confirmed: body.confirmed === true, previewShown: body.previewShown === true },
      );
      logPhase5Audit(scopeFromReq(req), 'instagram_reply_comment', `Replied to comment ${body.commentId}`);
      res.json({ ok: true, result: out });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  app.post('/api/instagram/hide-comment', optionalAuth, async (req: AuthRequest, res) => {
    if (!requireSameOrigin(req, res)) return;
    const sid = req.cookies?.[META_SESSION_COOKIE_NAME] as string | undefined;
    const session = getMetaSession(sid);
    if (!session) {
      res.status(401).json({ error: 'Instagram not connected.' });
      return;
    }
    const body = req.body as { commentId?: string; hide?: boolean; confirmed?: boolean; previewShown?: boolean };
    try {
      const out = await hideInstagramCommentConfirmed(
        String(body.commentId ?? ''),
        Boolean(body.hide),
        session.pageAccessToken ?? session.accessToken,
        { confirmed: body.confirmed === true, previewShown: body.previewShown === true },
      );
      res.json({ ok: true, result: out });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  app.post('/api/instagram/send-dm', optionalAuth, async (req: AuthRequest, res) => {
    if (!requireSameOrigin(req, res)) return;
    const sid = req.cookies?.[META_SESSION_COOKIE_NAME] as string | undefined;
    const session = getMetaSession(sid);
    if (!session?.pageId) {
      res.status(401).json({ error: 'Instagram Business Page not connected.' });
      return;
    }
    const body = req.body as { recipientId?: string; messageText?: string; confirmed?: boolean; previewShown?: boolean };
    try {
      const out = await sendInstagramDmConfirmed(
        session.pageId,
        String(body.recipientId ?? ''),
        String(body.messageText ?? ''),
        session.pageAccessToken ?? session.accessToken,
        { confirmed: body.confirmed === true, previewShown: body.previewShown === true },
      );
      logPhase5Audit(scopeFromReq(req), 'instagram_send_dm', `Sent DM to ${body.recipientId}`);
      res.json({ ok: true, result: out });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  app.post('/api/instagram/publish', optionalAuth, async (req: AuthRequest, res) => {
    if (!requireSameOrigin(req, res)) return;
    const sid = req.cookies?.[META_SESSION_COOKIE_NAME] as string | undefined;
    const session = getMetaSession(sid);
    if (!session?.igAccountId) {
      res.status(401).json({ error: 'Instagram Business account not connected.' });
      return;
    }
    const body = req.body as {
      imageUrl?: string;
      videoUrl?: string;
      mediaType?: 'IMAGE' | 'REELS' | 'STORIES';
      caption?: string;
      confirmed?: boolean;
      previewShown?: boolean;
    };
    try {
      const out = await publishInstagramMediaConfirmed(
        session.igAccountId,
        {
          imageUrl: body.imageUrl,
          videoUrl: body.videoUrl,
          mediaType: body.mediaType ?? 'IMAGE',
          caption: String(body.caption ?? ''),
          confirmed: body.confirmed === true,
          previewShown: body.previewShown === true,
        },
        session.pageAccessToken ?? session.accessToken,
      );
      logPhase5Audit(scopeFromReq(req), 'instagram_publish', `Published ${body.mediaType ?? 'IMAGE'} post (${out.mediaId})`);
      res.json({ ok: true, result: out });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  app.get('/api/instagram/scheduled', optionalAuth, (req: AuthRequest, res) => {
    res.json({ ok: true, scheduled: listScheduledInstagramPosts(scopeFromReq(req)) });
  });

  app.post('/api/instagram/schedule', optionalAuth, (req: AuthRequest, res) => {
    if (!requireSameOrigin(req, res)) return;
    const body = req.body as {
      mediaType?: 'IMAGE' | 'REELS' | 'STORIES';
      mediaUrl?: string;
      caption?: string;
      scheduledForIso?: string;
      confirmed?: boolean;
      previewShown?: boolean;
    };
    if (body.confirmed !== true || body.previewShown !== true) {
      handlePhase5Error(
        res,
        new ConfirmationRequiredError('instagram_schedule_post', 'Review and confirm before scheduling this post.', {
          mediaType: body.mediaType ?? 'IMAGE',
          caption: body.caption ?? '',
          scheduledForIso: body.scheduledForIso ?? '',
        }),
      );
      return;
    }
    const post = scheduleInstagramPost(scopeFromReq(req), {
      mediaType: body.mediaType ?? 'IMAGE',
      mediaUrl: String(body.mediaUrl ?? ''),
      caption: String(body.caption ?? ''),
      scheduledForIso: String(body.scheduledForIso ?? new Date().toISOString()),
    });
    res.json({ ok: true, post });
  });

  // -------------------------------------------------------------------------
  // 3. UNIFIED MESSAGING TOOL (WhatsApp Business, Telegram, Discord, Assisted)
  // -------------------------------------------------------------------------
  app.get('/api/phase5/messages/status', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = scopeFromReq(req);
    res.json({
      ok: true,
      channels: {
        whatsapp_business: {
          configured:
            Boolean(credentialVault.getSecret(scopeKey, 'whatsapp_token')) &&
            Boolean(credentialVault.getSecret(scopeKey, 'whatsapp_phone_id')),
          mode: 'Official WhatsApp Business Cloud API',
        },
        telegram: {
          configured: Boolean(credentialVault.getSecret(scopeKey, 'telegram_bot')),
          mode: 'Official Telegram Bot API',
        },
        discord: {
          configured: Boolean(credentialVault.getSecret(scopeKey, 'discord_bot')),
          mode: 'Official Discord Bot API',
        },
        assisted_personal: {
          configured: true,
          mode: 'Confirm-before-send assisted handoff (no scraping, no passwords)',
        },
      },
    });
  });

  app.get('/api/phase5/messages/telegram', optionalAuth, async (req: AuthRequest, res) => {
    const token = credentialVault.getSecret(scopeFromReq(req), 'telegram_bot');
    if (!token) {
      res.status(400).json({ error: 'Add your Telegram Bot Token in Settings → API Keys & Secrets.' });
      return;
    }
    try {
      const messages = await readTelegramMessages(token);
      res.json({ ok: true, messages, summary: summarizeUnifiedMessages(messages), privacyBadge: 'Local only — stays on device' });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  app.post('/api/phase5/messages/telegram/send', optionalAuth, async (req: AuthRequest, res) => {
    if (!requireSameOrigin(req, res)) return;
    const token = credentialVault.getSecret(scopeFromReq(req), 'telegram_bot');
    if (!token) {
      res.status(400).json({ error: 'Telegram Bot Token is not configured.' });
      return;
    }
    const body = req.body as { chatId?: string; text?: string; replyToMessageId?: number; confirmed?: boolean; previewShown?: boolean };
    try {
      const out = await sendTelegramMessageConfirmed(token, {
        chatId: String(body.chatId ?? ''),
        text: String(body.text ?? ''),
        replyToMessageId: body.replyToMessageId,
        confirmed: body.confirmed === true,
        previewShown: body.previewShown === true,
      });
      logPhase5Audit(scopeFromReq(req), 'telegram_send', `Sent Telegram message to chat ${body.chatId}`);
      res.json({ ok: true, result: out });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  app.get('/api/phase5/messages/discord/:channelId', optionalAuth, async (req: AuthRequest, res) => {
    const token = credentialVault.getSecret(scopeFromReq(req), 'discord_bot');
    if (!token) {
      res.status(400).json({ error: 'Add your Discord Bot Token in Settings → API Keys & Secrets.' });
      return;
    }
    try {
      const messages = await readDiscordMessages(token, String(req.params.channelId ?? ''));
      res.json({ ok: true, messages, summary: summarizeUnifiedMessages(messages), privacyBadge: 'Local only — stays on device' });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  app.post('/api/phase5/messages/discord/send', optionalAuth, async (req: AuthRequest, res) => {
    if (!requireSameOrigin(req, res)) return;
    const token = credentialVault.getSecret(scopeFromReq(req), 'discord_bot');
    if (!token) {
      res.status(400).json({ error: 'Discord Bot Token is not configured.' });
      return;
    }
    const body = req.body as { channelId?: string; text?: string; replyToMessageId?: string; confirmed?: boolean; previewShown?: boolean };
    try {
      const out = await sendDiscordMessageConfirmed(token, {
        channelId: String(body.channelId ?? ''),
        text: String(body.text ?? ''),
        replyToMessageId: body.replyToMessageId,
        confirmed: body.confirmed === true,
        previewShown: body.previewShown === true,
      });
      logPhase5Audit(scopeFromReq(req), 'discord_send', `Sent Discord message to channel ${body.channelId}`);
      res.json({ ok: true, result: out });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  app.post('/api/phase5/messages/whatsapp/send', optionalAuth, async (req: AuthRequest, res) => {
    if (!requireSameOrigin(req, res)) return;
    const scopeKey = scopeFromReq(req);
    const token = credentialVault.getSecret(scopeKey, 'whatsapp_token');
    const phoneId = credentialVault.getSecret(scopeKey, 'whatsapp_phone_id');
    if (!token || !phoneId) {
      res.status(400).json({ error: 'Configure both WhatsApp Business Token and Phone Number ID in Settings → API Keys & Secrets.' });
      return;
    }
    const body = req.body as { to?: string; text?: string; confirmed?: boolean; previewShown?: boolean };
    try {
      const out = await sendWhatsAppBusinessConfirmed(token, phoneId, {
        to: String(body.to ?? ''),
        text: String(body.text ?? ''),
        confirmed: body.confirmed === true,
        previewShown: body.previewShown === true,
      });
      logPhase5Audit(scopeKey, 'whatsapp_send', `Sent WhatsApp Business message to ${body.to}`);
      res.json({ ok: true, result: out });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  app.post('/api/phase5/messages/assisted-handoff', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body as {
      platform?: 'whatsapp_personal' | 'instagram_personal';
      recipient?: string;
      draftText?: string;
      confirmed?: boolean;
      previewShown?: boolean;
    };
    try {
      const handoff = buildPersonalAssistedHandoff({
        platform: body.platform === 'instagram_personal' ? 'instagram_personal' : 'whatsapp_personal',
        recipient: String(body.recipient ?? ''),
        draftText: String(body.draftText ?? ''),
        confirmed: body.confirmed === true,
        previewShown: body.previewShown === true,
      });
      logPhase5Audit(scopeFromReq(req), 'personal_assisted_handoff', `Prepared manual handoff for ${handoff.platform}`);
      res.json({ ok: true, handoff });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  // -------------------------------------------------------------------------
  // 4. GOOGLE MAPS TRAVEL TIME & YOUTUBE API PROXY (Server-Side Keys Only)
  // -------------------------------------------------------------------------
  app.post('/api/phase5/maps/travel-time', optionalAuth, async (req: AuthRequest, res) => {
    const apiKey = credentialVault.getSecret(scopeFromReq(req), 'google_maps');
    if (!apiKey) {
      res.status(400).json({ error: 'Add your Google Maps API Key in Settings → API Keys & Secrets.' });
      return;
    }
    const body = req.body as { origin?: string; destination?: string; mode?: string };
    const origin = String(body.origin ?? '').trim();
    const destination = String(body.destination ?? '').trim();
    const mode = ['driving', 'walking', 'bicycling', 'transit'].includes(String(body.mode ?? ''))
      ? String(body.mode)
      : 'driving';
    if (!origin || !destination) {
      res.status(400).json({ error: 'Both origin and destination are required.' });
      return;
    }
    try {
      const params = new URLSearchParams({ origins: origin, destinations: destination, mode, key: apiKey });
      const resp = await fetchWithRateLimitBackoff(
        `https://maps.googleapis.com/maps/api/distancematrix/json?${params.toString()}`,
        {},
        { service: 'Google Maps Distance Matrix', maxRetries: 2 },
      );
      const data = (await resp.json()) as {
        status?: string;
        error_message?: string;
        rows?: Array<{ elements?: Array<{ status?: string; distance?: { text?: string }; duration?: { text?: string } }> }>;
      };
      if (data.status !== 'OK') {
        throw new Error(data.error_message || `Maps API status: ${data.status}`);
      }
      const el = data.rows?.[0]?.elements?.[0];
      res.json({
        ok: true,
        origin,
        destination,
        mode,
        distance: el?.distance?.text ?? 'Unknown',
        duration: el?.duration?.text ?? 'Unknown',
        elementStatus: el?.status ?? 'UNKNOWN',
      });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  app.get('/api/phase5/youtube/search', optionalAuth, async (req: AuthRequest, res) => {
    const apiKey = credentialVault.getSecret(scopeFromReq(req), 'youtube_api');
    if (!apiKey) {
      res.status(400).json({ error: 'Add a YouTube Data API Key in Settings → API Keys & Secrets or use signed-in YouTube Workspace scope.' });
      return;
    }
    const q = String(req.query.q ?? '').trim();
    if (!q) {
      res.status(400).json({ error: 'Query parameter q is required.' });
      return;
    }
    try {
      const params = new URLSearchParams({ part: 'snippet', type: 'video', q, maxResults: '8', key: apiKey });
      const resp = await fetchWithRateLimitBackoff(
        `https://www.googleapis.com/youtube/v3/search?${params.toString()}`,
        {},
        { service: 'YouTube Data API', maxRetries: 2 },
      );
      const data = (await resp.json()) as {
        items?: Array<{ id?: { videoId?: string }; snippet?: { title?: string; channelTitle?: string; description?: string } }>;
        error?: { message?: string };
      };
      if (!resp.ok) throw new Error(data.error?.message || `YouTube error (HTTP ${resp.status})`);
      res.json({
        ok: true,
        videos: (data.items ?? [])
          .filter((i) => Boolean(i.id?.videoId))
          .map((i) => ({
            videoId: i.id!.videoId!,
            title: i.snippet?.title ?? 'Untitled',
            channelTitle: i.snippet?.channelTitle ?? '',
            description: i.snippet?.description ?? '',
            url: `https://www.youtube.com/watch?v=${encodeURIComponent(i.id!.videoId!)}`,
          })),
      });
    } catch (err) {
      handlePhase5Error(res, err);
    }
  });

  // -------------------------------------------------------------------------
  // 5. PRIVACY ROUTE CHECK & AUDIT LOG
  // -------------------------------------------------------------------------
  app.post('/api/phase5/privacy/route', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body as {
      dataClass?: Phase5DataClass;
      approvedHostedForRequest?: boolean;
      localAvailable?: boolean;
    };
    const decision = resolvePrivacyRoute({
      dataClass: body.dataClass ?? 'private_comms',
      approvedHostedForRequest: body.approvedHostedForRequest === true,
      localAvailable: body.localAvailable !== false,
    });
    if (decision.leavingDevice) {
      logPhase5Audit(scopeFromReq(req), 'egress_approved', decision.reason, decision.badge);
    }
    res.json({ ok: true, decision });
  });

  app.get('/api/phase5/audit', optionalAuth, (req: AuthRequest, res) => {
    res.json({ ok: true, events: listPhase5Audit(scopeFromReq(req), 40) });
  });

  // -------------------------------------------------------------------------
  // 6. CROSS-APP WORKFLOWS
  // -------------------------------------------------------------------------
  app.get('/api/phase5/workflows', optionalAuth, (req: AuthRequest, res) => {
    res.json({ ok: true, workflows: listWorkflows(scopeFromReq(req)) });
  });

  app.post('/api/phase5/workflows', optionalAuth, (req: AuthRequest, res) => {
    const body = req.body as {
      name?: string;
      triggerType?: WorkflowTriggerType;
      triggerFilter?: string;
      actions?: WorkflowActionSpec[];
      permissions?: WorkflowPermissions;
    };
    if (!body.name?.trim()) {
      res.status(400).json({ error: 'Workflow name is required.' });
      return;
    }
    const wf = createWorkflow(scopeFromReq(req), {
      name: body.name,
      triggerType: body.triggerType ?? 'email',
      triggerFilter: body.triggerFilter ?? '',
      actions: Array.isArray(body.actions) ? body.actions : [],
      permissions: body.permissions ?? {
        canReadEmail: true,
        canReadInstagramDm: false,
        canWriteDrive: false,
        canWriteCalendar: false,
        canDraftReply: true,
        canNotify: true,
      },
    });
    res.status(201).json({ ok: true, workflow: wf });
  });

  app.delete('/api/phase5/workflows/:id', optionalAuth, (req: AuthRequest, res) => {
    const deleted = deleteWorkflow(scopeFromReq(req), String(req.params.id ?? ''));
    res.json({ ok: true, deleted });
  });

  app.post('/api/phase5/workflows/:id/dry-run', optionalAuth, (req: AuthRequest, res) => {
    const scopeKey = scopeFromReq(req);
    const wf = listWorkflows(scopeKey).find((w) => w.id === String(req.params.id ?? ''));
    if (!wf) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    const sample = (req.body ?? {}) as { text?: string; sender?: string; subject?: string };
    const result = dryRunWorkflow(wf, sample);
    logPhase5Audit(scopeKey, 'workflow_dry_run', `Dry-ran "${wf.name}" (wouldRun=${result.wouldRun}, injectionFlagged=${result.injectionFlagged})`);
    res.json(result);
  });
}
