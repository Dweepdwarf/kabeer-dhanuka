/**
 * Official Meta Graph API v21.0 Instagram Business/Creator Service.
 *
 * - Official Graph API ONLY (zero scraping, zero private APIs, zero password storage).
 * - Polling by default (documents optional webhook tunnel for real-time events).
 * - Every outbound reply, hide, schedule, or publish requires `confirmed: true && previewShown: true`.
 * - Incoming DMs and comments are scanned & wrapped strictly as untrusted DATA.
 */

import { fetchWithRateLimitBackoff } from './rateLimit.ts';
import {
  enforceConfirmBeforeSend,
  summarizeUntrustedTextLocally,
  wrapUntrustedData,
  type InjectionScanResult,
} from './untrustedContentGuard.ts';

const GRAPH_BASE = 'https://graph.facebook.com/v21.0';

async function graphFetch<T>(
  path: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  const separator = path.includes('?') ? '&' : '?';
  const url = `${GRAPH_BASE}${path}${separator}access_token=${encodeURIComponent(accessToken)}`;
  const res = await fetchWithRateLimitBackoff(url, init, { service: 'Instagram Graph API', maxRetries: 2 });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = data.error as { message?: string } | undefined;
    throw new Error(err?.message || `Instagram Graph API error (HTTP ${res.status}).`);
  }
  return data as T;
}

export interface InstagramConversationItem {
  id: string;
  updatedTime: string;
  participants: string[];
  latestMessage: string;
  senderName: string;
  injectionScan: InjectionScanResult;
  dataEnvelope: string;
}

export interface InstagramMediaItem {
  id: string;
  caption: string;
  mediaType: string;
  permalink?: string;
  timestamp?: string;
  likeCount?: number;
  commentsCount?: number;
}

export async function discoverLinkedInstagramAccount(userAccessToken: string): Promise<{
  pageId: string;
  pageName: string;
  pageAccessToken: string;
  igAccountId: string;
  igUsername: string;
} | null> {
  const res = await graphFetch<{
    data?: Array<{
      id: string;
      name: string;
      access_token?: string;
      instagram_business_account?: { id: string; username?: string };
    }>;
  }>('/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}', userAccessToken);

  const match = (res.data ?? []).find((p) => Boolean(p.instagram_business_account?.id));
  if (!match || !match.instagram_business_account) return null;
  return {
    pageId: match.id,
    pageName: match.name,
    pageAccessToken: match.access_token ?? userAccessToken,
    igAccountId: match.instagram_business_account.id,
    igUsername: match.instagram_business_account.username ?? match.name,
  };
}

export async function fetchInstagramMedia(
  igAccountId: string,
  accessToken: string,
  limit = 10,
): Promise<InstagramMediaItem[]> {
  const data = await graphFetch<{
    data?: Array<{
      id: string;
      caption?: string;
      media_type?: string;
      permalink?: string;
      timestamp?: string;
      like_count?: number;
      comments_count?: number;
    }>;
  }>(
    `/${encodeURIComponent(igAccountId)}/media?fields=id,caption,media_type,permalink,timestamp,like_count,comments_count&limit=${Math.min(25, limit)}`,
    accessToken,
  );
  return (data.data ?? []).map((m) => ({
    id: m.id,
    caption: m.caption ?? '',
    mediaType: m.media_type ?? 'IMAGE',
    permalink: m.permalink,
    timestamp: m.timestamp,
    likeCount: m.like_count,
    commentsCount: m.comments_count,
  }));
}

export async function fetchInstagramInsights(
  igAccountId: string,
  accessToken: string,
): Promise<Array<{ name: string; title: string; value: number }>> {
  const data = await graphFetch<{
    data?: Array<{ name: string; title?: string; values?: Array<{ value?: number }> }>;
  }>(
    `/${encodeURIComponent(igAccountId)}/insights?metric=impressions,reach,profile_views&period=day`,
    accessToken,
  );
  return (data.data ?? []).map((m) => ({
    name: m.name,
    title: m.title ?? m.name,
    value: Number(m.values?.[m.values.length - 1]?.value ?? 0),
  }));
}

export async function fetchInstagramConversations(
  pageId: string,
  pageAccessToken: string,
): Promise<InstagramConversationItem[]> {
  const data = await graphFetch<{
    data?: Array<{
      id: string;
      updated_time?: string;
      participants?: { data?: Array<{ username?: string; name?: string }> };
      messages?: { data?: Array<{ message?: string; from?: { username?: string; name?: string } }> };
    }>;
  }>(
    `/${encodeURIComponent(pageId)}/conversations?platform=instagram&fields=id,updated_time,participants,messages.limit(1){message,from}`,
    pageAccessToken,
  );

  return (data.data ?? []).map((c) => {
    const latest = c.messages?.data?.[0];
    const sender = latest?.from?.username ?? latest?.from?.name ?? 'Unknown';
    const rawMsg = latest?.message ?? '';
    const wrapped = wrapUntrustedData('instagram_dm', rawMsg, { id: c.id, sender });
    return {
      id: c.id,
      updatedTime: c.updated_time ?? '',
      participants: (c.participants?.data ?? []).map((p) => p.username ?? p.name ?? '').filter(Boolean),
      latestMessage: wrapped.scan.sanitizedText,
      senderName: sender,
      injectionScan: wrapped.scan,
      dataEnvelope: wrapped.envelope,
    };
  });
}

export async function fetchInstagramComments(mediaId: string, accessToken: string) {
  const data = await graphFetch<{
    data?: Array<{ id: string; text?: string; username?: string; timestamp?: string; hidden?: boolean }>;
  }>(`/${encodeURIComponent(mediaId)}/comments?fields=id,text,username,timestamp,hidden`, accessToken);
  return (data.data ?? []).map((c) => {
    const wrapped = wrapUntrustedData('instagram_comment', c.text ?? '', { id: c.id, sender: c.username });
    return {
      id: c.id,
      username: c.username ?? 'unknown',
      text: wrapped.scan.sanitizedText,
      timestamp: c.timestamp ?? '',
      hidden: Boolean(c.hidden),
      injectionScan: wrapped.scan,
      dataEnvelope: wrapped.envelope,
    };
  });
}

export async function replyInstagramCommentConfirmed(
  commentId: string,
  message: string,
  accessToken: string,
  opts: { confirmed: boolean; previewShown: boolean },
): Promise<{ id: string }> {
  enforceConfirmBeforeSend({
    actionType: 'instagram_reply_comment',
    confirmed: opts.confirmed,
    previewShown: opts.previewShown,
    preview: { commentId, message },
  });
  return graphFetch<{ id: string }>(`/${encodeURIComponent(commentId)}/replies`, accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: message.trim() }),
  });
}

export async function hideInstagramCommentConfirmed(
  commentId: string,
  hide: boolean,
  accessToken: string,
  opts: { confirmed: boolean; previewShown: boolean },
): Promise<{ success: boolean }> {
  enforceConfirmBeforeSend({
    actionType: 'instagram_hide_comment',
    confirmed: opts.confirmed,
    previewShown: opts.previewShown,
    preview: { commentId, hide },
  });
  return graphFetch<{ success: boolean }>(`/${encodeURIComponent(commentId)}`, accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hide }),
  });
}

export async function sendInstagramDmConfirmed(
  pageId: string,
  recipientId: string,
  messageText: string,
  pageAccessToken: string,
  opts: { confirmed: boolean; previewShown: boolean },
): Promise<{ message_id?: string }> {
  enforceConfirmBeforeSend({
    actionType: 'instagram_send_dm',
    confirmed: opts.confirmed,
    previewShown: opts.previewShown,
    preview: { recipientId, messageText },
  });
  return graphFetch<{ message_id?: string }>(`/${encodeURIComponent(pageId)}/messages`, pageAccessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recipient: { id: recipientId.trim() },
      message: { text: messageText.trim() },
    }),
  });
}

export async function publishInstagramMediaConfirmed(
  igAccountId: string,
  params: {
    imageUrl?: string;
    videoUrl?: string;
    mediaType: 'IMAGE' | 'REELS' | 'STORIES';
    caption: string;
    confirmed: boolean;
    previewShown: boolean;
  },
  accessToken: string,
): Promise<{ containerId: string; mediaId: string }> {
  enforceConfirmBeforeSend({
    actionType: 'instagram_publish_post',
    confirmed: params.confirmed,
    previewShown: params.previewShown,
    preview: { mediaType: params.mediaType, caption: params.caption, imageUrl: params.imageUrl, videoUrl: params.videoUrl },
  });

  const payload: Record<string, string> = { caption: params.caption.trim() };
  if (params.mediaType === 'REELS' && params.videoUrl) {
    payload.media_type = 'REELS';
    payload.video_url = params.videoUrl.trim();
  } else if (params.mediaType === 'STORIES' && params.imageUrl) {
    payload.media_type = 'STORIES';
    payload.image_url = params.imageUrl.trim();
  } else if (params.imageUrl) {
    payload.image_url = params.imageUrl.trim();
  } else {
    throw new Error('A public HTTPS imageUrl (or videoUrl for Reels) is required by the Meta Graph API.');
  }

  const container = await graphFetch<{ id: string }>(
    `/${encodeURIComponent(igAccountId)}/media`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  );

  const published = await graphFetch<{ id: string }>(
    `/${encodeURIComponent(igAccountId)}/media_publish`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ creation_id: container.id }),
    },
  );

  return { containerId: container.id, mediaId: published.id };
}

export function buildLocalInstagramDrafts(params: { topic: string; style?: string }) {
  const cleanTopic = params.topic.trim() || 'new update';
  const words = cleanTopic
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 3)
    .slice(0, 5);
  const hashtags = [...new Set([...words.map((w) => `#${w}`), '#behindthescenes', '#creator', '#daily'])];
  return {
    caption: `${cleanTopic} — sharing a quick look at what we've been building lately. What do you think?`,
    hashtags,
    bestTimeSuggestion: 'Tue–Thu between 11:00 AM–1:00 PM or 6:30 PM–8:30 PM local time (adjust once Insights has 14+ days of audience activity).',
    styleNote: params.style ? `Styled for: ${params.style}` : 'Local draft — stays on device until you approve posting.',
    imageHookNote: 'Connect your image generator or paste a public HTTPS media URL to preview before publishing.',
  };
}

export function summarizeInstagramActivityLocally(params: {
  dms: Array<{ senderName: string; latestMessage: string }>;
  media: InstagramMediaItem[];
}) {
  const dmSummary = summarizeUntrustedTextLocally(
    params.dms.map((d) => ({ title: 'Instagram DM', sender: d.senderName, body: d.latestMessage })),
  );
  const totalLikes = params.media.reduce((s, m) => s + (m.likeCount ?? 0), 0);
  const totalComments = params.media.reduce((s, m) => s + (m.commentsCount ?? 0), 0);
  return {
    summaryText: `Recent posts: ${params.media.length} (${totalLikes} likes, ${totalComments} comments).\n${dmSummary.summaryText}`,
    spokenSummary: `Across your last ${params.media.length} posts you have ${totalLikes} likes and ${totalComments} comments. ${dmSummary.spokenSummary}`,
    flaggedCount: dmSummary.flaggedCount,
  };
}
