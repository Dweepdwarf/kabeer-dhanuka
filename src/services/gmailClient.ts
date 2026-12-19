/**
 * Client-side Gmail REST API helper using an in-memory Google OAuth access token only.
 *
 * Security invariants:
 * - Access tokens are NEVER persisted in localStorage, sessionStorage, or server logs.
 * - Sending an email ALWAYS requires passing `confirmed: true` from an explicit UI confirmation step.
 */

const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

let inMemoryGmailToken: string | null = null;
let inMemoryTokenExpiresAt = 0;

export function setInMemoryGmailToken(token: string | null, expiresInSec = 3500): void {
  inMemoryGmailToken = token && token.trim() ? token.trim() : null;
  inMemoryTokenExpiresAt = inMemoryGmailToken ? Date.now() + expiresInSec * 1000 : 0;
}

export function clearInMemoryGmailToken(): void {
  inMemoryGmailToken = null;
  inMemoryTokenExpiresAt = 0;
}

export function hasActiveGmailToken(): boolean {
  return Boolean(inMemoryGmailToken && Date.now() < inMemoryTokenExpiresAt);
}

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  unread: boolean;
}

async function gmailFetch<T>(path: string, init?: RequestInit): Promise<T> {
  if (!hasActiveGmailToken() || !inMemoryGmailToken) {
    throw new Error('Gmail authorization is required. Sign in with Google to grant Gmail access.');
  }
  const res = await fetch(`${GMAIL_API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${inMemoryGmailToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    clearInMemoryGmailToken();
    throw new Error('Gmail session expired. Please re-authorize Gmail access.');
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message || `Gmail API request failed (${res.status}).`);
  }
  return (await res.json()) as T;
}

function getHeader(
  headers: Array<{ name: string; value: string }> | undefined,
  name: string,
): string {
  const found = headers?.find((h) => h.name.toLowerCase() === name.toLowerCase());
  return found?.value ?? '';
}

function encodeBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function buildRfc2822Message(params: { to: string; subject: string; body: string }): string {
  const cleanTo = params.to.replace(/[\r\n]/g, '').trim();
  const cleanSubject = params.subject.replace(/[\r\n]/g, '').trim();
  return [
    `To: ${cleanTo}`,
    `Subject: ${cleanSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    params.body,
  ].join('\r\n');
}

export async function listRecentGmailMessages(options?: {
  query?: string;
  maxResults?: number;
}): Promise<GmailMessageSummary[]> {
  const q = options?.query ? `&q=${encodeURIComponent(options.query)}` : '';
  const max = Math.max(1, Math.min(20, options?.maxResults ?? 10));
  const list = await gmailFetch<{ messages?: Array<{ id: string; threadId: string }> }>(
    `/messages?maxResults=${max}${q}`,
  );
  const refs = list.messages ?? [];
  if (refs.length === 0) return [];

  const details = await Promise.all(
    refs.map((ref) =>
      gmailFetch<{
        id: string;
        threadId: string;
        snippet?: string;
        labelIds?: string[];
        payload?: { headers?: Array<{ name: string; value: string }> };
      }>(`/messages/${ref.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`),
    ),
  );

  return details.map((d) => ({
    id: d.id,
    threadId: d.threadId,
    subject: getHeader(d.payload?.headers, 'Subject') || '(No subject)',
    from: getHeader(d.payload?.headers, 'From') || 'Unknown sender',
    date: getHeader(d.payload?.headers, 'Date'),
    snippet: d.snippet ?? '',
    unread: Array.isArray(d.labelIds) && d.labelIds.includes('UNREAD'),
  }));
}

export async function createGmailDraft(params: {
  to: string;
  subject: string;
  body: string;
}): Promise<{ id: string }> {
  const raw = encodeBase64Url(buildRfc2822Message(params));
  return await gmailFetch<{ id: string }>('/drafts', {
    method: 'POST',
    body: JSON.stringify({ message: { raw } }),
  });
}

export async function sendGmailMessage(params: {
  to: string;
  subject: string;
  body: string;
  confirmed: boolean;
}): Promise<{ id: string; threadId: string }> {
  if (params.confirmed !== true) {
    throw new Error('Explicit user confirmation is required before sending any email.');
  }
  const raw = encodeBase64Url(buildRfc2822Message(params));
  return await gmailFetch<{ id: string; threadId: string }>('/messages/send', {
    method: 'POST',
    body: JSON.stringify({ raw }),
  });
}
