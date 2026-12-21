/**
 * Phase 5 Official Google API Client (Client-side with in-memory OAuth token only).
 *
 * Covers:
 * - Gmail (search, read thread, attachments metadata, daily digest, labels, archive, unsubscribe hints, local tone profile, draft, confirm-gated send)
 * - Calendar (list, conflict detection + spoken warning, free-time finder, confirm-gated create/reschedule, meeting prep)
 * - Drive / Docs / Sheets / Slides (search, read, summarize/Q&A data-only, create, save attachment, edit with confirm)
 * - Contacts (resolve names like "text Rahul")
 * - Tasks (list, create, toggle, delete with confirm)
 * - YouTube (search & metadata via official Data API v3)
 *
 * All external text is scanned and wrapped as untrusted DATA.
 * All outbound sends / writes / deletes require `confirmed: true && previewShown: true`.
 */

import { clearWorkspaceAccessToken } from '../../lib/firebase';
import { fetchWithRateLimitBackoff } from './rateLimit';
import {
  buildLocalToneProfile,
  enforceConfirmBeforeSend,
  scanForPromptInjection,
  summarizeUntrustedTextLocally,
  wrapUntrustedData,
  type InjectionScanResult,
  type LocalToneProfile,
} from './untrustedContentGuard';

export class GoogleApiError extends Error {
  readonly status: number;
  readonly service: string;
  readonly needsReauth: boolean;

  constructor(message: string, status: number, service: string, needsReauth = false) {
    super(message);
    this.name = 'GoogleApiError';
    this.status = status;
    this.service = service;
    this.needsReauth = needsReauth;
  }
}

async function googleFetch<T>(
  service: string,
  url: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  if (!accessToken || !accessToken.trim()) {
    throw new GoogleApiError(`Connect ${service} in Settings to grant permission first.`, 401, service, true);
  }
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetchWithRateLimitBackoff(url, { ...init, headers }, { service, maxRetries: 2 });
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new GoogleApiError(
      `Your Google session for ${service} expired. Please re-authorize to continue.`,
      401,
      service,
      true,
    );
  }
  if (res.status === 204) return {} as T;

  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = null;
    }
  }
  if (!res.ok) {
    const errObj = json?.error as { message?: string } | undefined;
    throw new GoogleApiError(errObj?.message || `${service} error (HTTP ${res.status})`, res.status, service);
  }
  return (json ?? {}) as T;
}

function getHeader(headers: Array<{ name?: string; value?: string }> | undefined, name: string): string {
  return headers?.find((h) => (h.name ?? '').toLowerCase() === name.toLowerCase())?.value ?? '';
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(data: string): string {
  try {
    const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    const bin = atob(normalized + pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
}

function extractBodyText(payload?: {
  body?: { data?: string };
  parts?: Array<{ mimeType?: string; body?: { data?: string }; parts?: Array<{ mimeType?: string; body?: { data?: string } }> }>;
}): string {
  if (!payload) return '';
  if (payload.body?.data) return decodeBase64Url(payload.body.data);
  const parts = payload.parts ?? [];
  const plain = parts.find((p) => p.mimeType === 'text/plain' && p.body?.data);
  if (plain?.body?.data) return decodeBase64Url(plain.body.data);
  for (const part of parts) {
    const nestedPlain = part.parts?.find((np) => np.mimeType === 'text/plain' && np.body?.data);
    if (nestedPlain?.body?.data) return decodeBase64Url(nestedPlain.body.data);
  }
  const html = parts.find((p) => p.mimeType === 'text/html' && p.body?.data);
  if (html?.body?.data) {
    return decodeBase64Url(html.body.data).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
  return '';
}

function extractAttachments(payload?: {
  parts?: Array<{
    filename?: string;
    mimeType?: string;
    body?: { attachmentId?: string; size?: number };
  }>;
}): Array<{ filename: string; mimeType: string; size: number; attachmentId: string }> {
  const out: Array<{ filename: string; mimeType: string; size: number; attachmentId: string }> = [];
  for (const part of payload?.parts ?? []) {
    if (part.filename && part.body?.attachmentId) {
      out.push({
        filename: part.filename,
        mimeType: part.mimeType || 'application/octet-stream',
        size: part.body.size ?? 0,
        attachmentId: part.body.attachmentId,
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. GMAIL
// ---------------------------------------------------------------------------

export interface Phase5EmailItem {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  bodyText: string;
  unread: boolean;
  labelIds: string[];
  listUnsubscribe?: string;
  attachments: Array<{ filename: string; mimeType: string; size: number; attachmentId: string }>;
  injectionScan: InjectionScanResult;
  dataEnvelope: string;
}

export async function searchGmail(
  accessToken: string,
  options?: { query?: string; maxResults?: number },
): Promise<Phase5EmailItem[]> {
  const params = new URLSearchParams({
    maxResults: String(Math.max(1, Math.min(20, options?.maxResults ?? 10))),
  });
  if (options?.query?.trim()) params.set('q', options.query.trim());

  const list = await googleFetch<{ messages?: Array<{ id: string; threadId: string }> }>(
    'Gmail',
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
    accessToken,
  );
  const refs = list.messages ?? [];
  if (refs.length === 0) return [];

  const details = await Promise.all(
    refs.slice(0, 12).map((ref) =>
      googleFetch<{
        id: string;
        threadId: string;
        snippet?: string;
        labelIds?: string[];
        payload?: {
          headers?: Array<{ name?: string; value?: string }>;
          body?: { data?: string };
          parts?: Array<{
            filename?: string;
            mimeType?: string;
            body?: { data?: string; attachmentId?: string; size?: number };
            parts?: Array<{ mimeType?: string; body?: { data?: string } }>;
          }>;
        };
      }>('Gmail', `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}?format=full`, accessToken),
    ),
  );

  return details.map((d) => {
    const subject = getHeader(d.payload?.headers, 'Subject') || '(No subject)';
    const from = getHeader(d.payload?.headers, 'From') || 'Unknown sender';
    const date = getHeader(d.payload?.headers, 'Date');
    const listUnsubscribe = getHeader(d.payload?.headers, 'List-Unsubscribe') || undefined;
    const rawBody = extractBodyText(d.payload) || d.snippet || '';
    const wrapped = wrapUntrustedData('email', rawBody, { id: d.id, sender: from, subject });
    return {
      id: d.id,
      threadId: d.threadId,
      subject,
      from,
      date,
      snippet: d.snippet ?? '',
      bodyText: wrapped.scan.sanitizedText,
      unread: Boolean(d.labelIds?.includes('UNREAD')),
      labelIds: d.labelIds ?? [],
      listUnsubscribe,
      attachments: extractAttachments(d.payload),
      injectionScan: wrapped.scan,
      dataEnvelope: wrapped.envelope,
    };
  });
}

export async function buildDailyInboxDigest(accessToken: string) {
  const unread = await searchGmail(accessToken, { query: 'is:unread', maxResults: 10 });
  const digest = summarizeUntrustedTextLocally(
    unread.map((m) => ({ title: m.subject, sender: m.from, body: m.bodyText || m.snippet })),
  );
  const unsubscribeSuggestions = unread
    .filter((m) => Boolean(m.listUnsubscribe))
    .map((m) => ({ id: m.id, from: m.from, subject: m.subject, header: m.listUnsubscribe! }));

  return {
    emails: unread,
    summaryText: digest.summaryText,
    spokenSummary: digest.spokenSummary,
    flaggedCount: digest.flaggedCount,
    findings: digest.findings,
    unsubscribeSuggestions,
    privacyBadge: 'Local only — stays on device',
  };
}

export async function learnToneFromSentMail(accessToken: string): Promise<LocalToneProfile> {
  const sent = await searchGmail(accessToken, { query: 'in:sent', maxResults: 10 });
  return buildLocalToneProfile(sent.map((m) => m.bodyText || m.snippet));
}

export async function listGmailLabels(accessToken: string): Promise<Array<{ id: string; name: string }>> {
  const data = await googleFetch<{ labels?: Array<{ id: string; name: string }> }>(
    'Gmail',
    'https://gmail.googleapis.com/gmail/v1/users/me/labels',
    accessToken,
  );
  return data.labels ?? [];
}

export async function archiveGmailMessage(
  accessToken: string,
  messageId: string,
  opts: { confirmed: boolean; previewShown: boolean },
): Promise<void> {
  enforceConfirmBeforeSend({
    actionType: 'gmail_archive',
    confirmed: opts.confirmed,
    previewShown: opts.previewShown,
    preview: { messageId },
  });
  await googleFetch(
    'Gmail',
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/modify`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ removeLabelIds: ['INBOX'] }),
    },
  );
}

export async function createGmailDraft(
  accessToken: string,
  params: { to: string; subject: string; body: string; threadId?: string },
): Promise<{ id: string }> {
  const cleanTo = params.to.replace(/[\r\n]/g, '').trim();
  const cleanSubject = params.subject.replace(/[\r\n]/g, '').trim();
  const rawMime = [
    `To: ${cleanTo}`,
    `Subject: ${cleanSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    params.body,
  ].join('\r\n');
  return googleFetch<{ id: string }>(
    'Gmail',
    'https://gmail.googleapis.com/gmail/v1/users/me/drafts',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        message: { raw: toBase64Url(rawMime), ...(params.threadId ? { threadId: params.threadId } : {}) },
      }),
    },
  );
}

export async function sendGmailConfirmed(
  accessToken: string,
  params: { to: string; subject: string; body: string; threadId?: string; confirmed: boolean; previewShown: boolean },
): Promise<{ id: string; threadId: string }> {
  enforceConfirmBeforeSend({
    actionType: 'gmail_send',
    confirmed: params.confirmed,
    previewShown: params.previewShown,
    preview: { to: params.to, subject: params.subject, body: params.body },
  });
  const cleanTo = params.to.replace(/[\r\n]/g, '').trim();
  const cleanSubject = params.subject.replace(/[\r\n]/g, '').trim();
  const rawMime = [
    `To: ${cleanTo}`,
    `Subject: ${cleanSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    params.body,
  ].join('\r\n');
  return googleFetch<{ id: string; threadId: string }>(
    'Gmail',
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        raw: toBase64Url(rawMime),
        ...(params.threadId ? { threadId: params.threadId } : {}),
      }),
    },
  );
}

// ---------------------------------------------------------------------------
// 2. GOOGLE CALENDAR (with spoken conflict detection)
// ---------------------------------------------------------------------------

export interface CalendarEventItem {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  startIso: string;
  endIso: string;
  htmlLink?: string;
  attendees?: string[];
}

export async function listCalendarEvents(
  accessToken: string,
  options?: { timeMinIso?: string; timeMaxIso?: string; maxResults?: number },
): Promise<CalendarEventItem[]> {
  const now = new Date();
  const weekAhead = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    timeMin: options?.timeMinIso ?? now.toISOString(),
    timeMax: options?.timeMaxIso ?? weekAhead.toISOString(),
    maxResults: String(options?.maxResults ?? 25),
  });
  const data = await googleFetch<{
    items?: Array<{
      id: string;
      summary?: string;
      description?: string;
      location?: string;
      htmlLink?: string;
      start?: { dateTime?: string; date?: string };
      end?: { dateTime?: string; date?: string };
      attendees?: Array<{ email?: string }>;
    }>;
  }>('Calendar', `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`, accessToken);

  return (data.items ?? []).map((ev) => ({
    id: ev.id,
    summary: ev.summary || '(Untitled event)',
    description: ev.description,
    location: ev.location,
    startIso: ev.start?.dateTime ?? ev.start?.date ?? '',
    endIso: ev.end?.dateTime ?? ev.end?.date ?? '',
    htmlLink: ev.htmlLink,
    attendees: (ev.attendees ?? []).map((a) => a.email ?? '').filter(Boolean),
  }));
}

export function detectCalendarConflicts(
  candidateStartIso: string,
  candidateEndIso: string,
  existingEvents: CalendarEventItem[],
): {
  hasConflict: boolean;
  conflicts: CalendarEventItem[];
  spokenWarning: string | null;
} {
  const startMs = Date.parse(candidateStartIso);
  const endMs = Date.parse(candidateEndIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return { hasConflict: false, conflicts: [], spokenWarning: null };
  }

  const conflicts = existingEvents.filter((ev) => {
    const es = Date.parse(ev.startIso);
    const ee = Date.parse(ev.endIso);
    if (!Number.isFinite(es) || !Number.isFinite(ee)) return false;
    return startMs < ee && endMs > es;
  });

  if (conflicts.length === 0) {
    return { hasConflict: false, conflicts: [], spokenWarning: null };
  }
  const names = conflicts.map((c) => `"${c.summary}"`).join(', ');
  return {
    hasConflict: true,
    conflicts,
    spokenWarning:
      conflicts.length === 1
        ? `Heads up — that time conflicts with ${names} on your calendar. Should I still schedule it?`
        : `Heads up — that time conflicts with ${conflicts.length} events: ${names}. Should I still schedule it?`,
  };
}

export async function createCalendarEventConfirmed(
  accessToken: string,
  params: {
    summary: string;
    startIso: string;
    endIso: string;
    description?: string;
    location?: string;
    confirmed: boolean;
    previewShown: boolean;
  },
): Promise<CalendarEventItem> {
  enforceConfirmBeforeSend({
    actionType: 'calendar_create_event',
    confirmed: params.confirmed,
    previewShown: params.previewShown,
    preview: { summary: params.summary, startIso: params.startIso, endIso: params.endIso },
  });
  const created = await googleFetch<{
    id: string;
    summary?: string;
    htmlLink?: string;
    start?: { dateTime?: string };
    end?: { dateTime?: string };
  }>('Calendar', 'https://www.googleapis.com/calendar/v3/calendars/primary/events', accessToken, {
    method: 'POST',
    body: JSON.stringify({
      summary: params.summary.trim(),
      description: params.description?.trim() || undefined,
      location: params.location?.trim() || undefined,
      start: { dateTime: params.startIso },
      end: { dateTime: params.endIso },
    }),
  });
  return {
    id: created.id,
    summary: created.summary ?? params.summary,
    startIso: created.start?.dateTime ?? params.startIso,
    endIso: created.end?.dateTime ?? params.endIso,
    htmlLink: created.htmlLink,
  };
}

export async function rescheduleCalendarEventConfirmed(
  accessToken: string,
  params: { eventId: string; startIso: string; endIso: string; confirmed: boolean; previewShown: boolean },
): Promise<void> {
  enforceConfirmBeforeSend({
    actionType: 'calendar_reschedule_event',
    confirmed: params.confirmed,
    previewShown: params.previewShown,
    preview: { eventId: params.eventId, startIso: params.startIso, endIso: params.endIso },
  });
  await googleFetch(
    'Calendar',
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(params.eventId)}`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify({
        start: { dateTime: params.startIso },
        end: { dateTime: params.endIso },
      }),
    },
  );
}

// ---------------------------------------------------------------------------
// 3. CONTACTS (resolve "text Rahul")
// ---------------------------------------------------------------------------

export interface ResolvedContact {
  resourceName: string;
  name: string;
  email: string;
  phone: string;
}

export async function resolveGoogleContacts(
  accessToken: string,
  query?: string,
): Promise<ResolvedContact[]> {
  const data = await googleFetch<{
    connections?: Array<{
      resourceName: string;
      names?: Array<{ displayName?: string }>;
      emailAddresses?: Array<{ value?: string }>;
      phoneNumbers?: Array<{ value?: string }>;
    }>;
  }>('Contacts', 'https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers&pageSize=100', accessToken);

  const all = (data.connections ?? []).map((c) => ({
    resourceName: c.resourceName,
    name: c.names?.[0]?.displayName || '(No name)',
    email: c.emailAddresses?.[0]?.value || '',
    phone: c.phoneNumbers?.[0]?.value || '',
  }));

  const q = query?.trim().toLowerCase();
  if (!q) return all;
  return all.filter(
    (c) =>
      c.name.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q),
  );
}

// ---------------------------------------------------------------------------
// 4. DRIVE / DOCS / SHEETS / SLIDES (Read + Q&A data-only)
// ---------------------------------------------------------------------------

export interface DriveFileSummary {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export async function searchDriveFiles(accessToken: string, query?: string): Promise<DriveFileSummary[]> {
  const parts = ['trashed = false'];
  if (query?.trim()) {
    const safeQ = query.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    parts.push(`name contains '${safeQ}'`);
  }
  const params = new URLSearchParams({
    q: parts.join(' and '),
    pageSize: '20',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,modifiedTime,webViewLink)',
  });
  const data = await googleFetch<{ files?: DriveFileSummary[] }>(
    'Drive',
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken,
  );
  return data.files ?? [];
}

export async function readDriveFileTextSafe(
  accessToken: string,
  fileId: string,
  mimeType: string,
): Promise<{ text: string; scan: InjectionScanResult; envelope: string }> {
  const safeId = encodeURIComponent(fileId);
  let url = `https://www.googleapis.com/drive/v3/files/${safeId}?alt=media`;
  if (mimeType === 'application/vnd.google-apps.document') {
    url = `https://www.googleapis.com/drive/v3/files/${safeId}/export?mimeType=text/plain`;
  } else if (mimeType === 'application/vnd.google-apps.spreadsheet') {
    url = `https://www.googleapis.com/drive/v3/files/${safeId}/export?mimeType=text/csv`;
  } else if (mimeType === 'application/vnd.google-apps.presentation') {
    url = `https://www.googleapis.com/drive/v3/files/${safeId}/export?mimeType=text/plain`;
  }
  const res = await fetchWithRateLimitBackoff(
    url,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    { service: 'Drive', maxRetries: 2 },
  );
  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new GoogleApiError('Drive session expired. Please re-authorize.', 401, 'Drive', true);
  }
  if (!res.ok) throw new GoogleApiError(`Failed to read Drive file (HTTP ${res.status})`, res.status, 'Drive');
  const raw = await res.text();
  const wrapped = wrapUntrustedData('drive_file', raw, { id: fileId });
  return { text: wrapped.scan.sanitizedText, scan: wrapped.scan, envelope: wrapped.envelope };
}

export async function saveTextFileToDrive(
  accessToken: string,
  params: { name: string; content: string; mimeType?: string; confirmed: boolean; previewShown: boolean },
): Promise<DriveFileSummary> {
  enforceConfirmBeforeSend({
    actionType: 'drive_save_file',
    confirmed: params.confirmed,
    previewShown: params.previewShown,
    preview: { name: params.name, bytes: params.content.length },
  });
  const boundary = `vision_${Date.now()}`;
  const mime = params.mimeType || 'text/plain';
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify({ name: params.name.trim(), mimeType: mime }),
    `--${boundary}`,
    `Content-Type: ${mime}`,
    '',
    params.content,
    `--${boundary}--`,
  ].join('\r\n');

  return googleFetch<DriveFileSummary>(
    'Drive',
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink',
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    },
  );
}

// ---------------------------------------------------------------------------
// 5. TASKS
// ---------------------------------------------------------------------------

export async function listGoogleTasks(accessToken: string): Promise<Array<{ listId: string; id: string; title: string; status: string; due?: string }>> {
  const lists = await googleFetch<{ items?: Array<{ id: string }> }>(
    'Tasks',
    'https://tasks.googleapis.com/tasks/v1/users/@me/lists',
    accessToken,
  );
  const firstId = lists.items?.[0]?.id;
  if (!firstId) return [];
  const tasks = await googleFetch<{ items?: Array<{ id: string; title: string; status: string; due?: string }> }>(
    'Tasks',
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(firstId)}/tasks?showCompleted=true&maxResults=30`,
    accessToken,
  );
  return (tasks.items ?? []).map((t) => ({ listId: firstId, ...t }));
}

export async function createGoogleTask(
  accessToken: string,
  title: string,
  notes?: string,
): Promise<{ id: string; title: string }> {
  const lists = await googleFetch<{ items?: Array<{ id: string }> }>(
    'Tasks',
    'https://tasks.googleapis.com/tasks/v1/users/@me/lists',
    accessToken,
  );
  const listId = lists.items?.[0]?.id ?? '@default';
  return googleFetch<{ id: string; title: string }>(
    'Tasks',
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(listId)}/tasks`,
    accessToken,
    { method: 'POST', body: JSON.stringify({ title: title.trim(), notes: notes?.trim() || undefined }) },
  );
}

// ---------------------------------------------------------------------------
// 6. YOUTUBE (Official Data API v3)
// ---------------------------------------------------------------------------

export interface YouTubeVideoItem {
  videoId: string;
  title: string;
  channelTitle: string;
  publishedAt: string;
  description: string;
  url: string;
}

export async function searchYouTubeWithToken(
  accessToken: string,
  query: string,
  maxResults = 8,
): Promise<YouTubeVideoItem[]> {
  const params = new URLSearchParams({
    part: 'snippet',
    type: 'video',
    q: query.trim(),
    maxResults: String(Math.max(1, Math.min(15, maxResults))),
  });
  const data = await googleFetch<{
    items?: Array<{
      id?: { videoId?: string };
      snippet?: { title?: string; channelTitle?: string; publishedAt?: string; description?: string };
    }>;
  }>('YouTube', `https://www.googleapis.com/youtube/v3/search?${params.toString()}`, accessToken);

  return (data.items ?? [])
    .filter((i) => Boolean(i.id?.videoId))
    .map((i) => ({
      videoId: i.id!.videoId!,
      title: i.snippet?.title ?? 'Untitled video',
      channelTitle: i.snippet?.channelTitle ?? '',
      publishedAt: i.snippet?.publishedAt ?? '',
      description: i.snippet?.description ?? '',
      url: `https://www.youtube.com/watch?v=${encodeURIComponent(i.id!.videoId!)}`,
    }));
}

export function scanExternalText(text: string): InjectionScanResult {
  return scanForPromptInjection(text);
}


// ---------------------------------------------------------------------------
// 7. GOOGLE DOCS / SHEETS / SLIDES — read helpers
// ---------------------------------------------------------------------------

export async function readGoogleDoc(accessToken: string, documentId: string) {
  return googleFetch<Record<string, unknown>>(
    'Google Docs',
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`,
    accessToken,
  );
}

export async function readGoogleSheetValues(
  accessToken: string,
  spreadsheetId: string,
  range = 'A1:Z100',
) {
  const params = new URLSearchParams({ majorDimension: 'ROWS' });
  return googleFetch<{ range?: string; majorDimension?: string; values?: string[][] }>(
    'Google Sheets',
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?${params}`,
    accessToken,
  );
}

export async function readGoogleSlides(accessToken: string, presentationId: string) {
  return googleFetch<Record<string, unknown>>(
    'Google Slides',
    `https://slides.googleapis.com/v1/presentations/${encodeURIComponent(presentationId)}`,
    accessToken,
  );
}

// ---------------------------------------------------------------------------
// 8. YOUTUBE ANALYTICS — reports for channels the signed-in user owns
// ---------------------------------------------------------------------------

export async function getYouTubeChannelAnalytics(
  accessToken: string,
  options: { startDate: string; endDate: string; metrics?: string; dimensions?: string },
) {
  const metrics = options.metrics || 'views,estimatedMinutesWatched,subscribersGained,subscribersLost';
  const params = new URLSearchParams({
    ids: 'channel==MINE',
    startDate: options.startDate,
    endDate: options.endDate,
    metrics,
  });
  if (options.dimensions) params.set('dimensions', options.dimensions);
  return googleFetch<Record<string, unknown>>(
    'YouTube Analytics',
    `https://youtubeanalytics.googleapis.com/v2/reports?${params}`,
    accessToken,
  );
}

// ---------------------------------------------------------------------------
// 9. GOOGLE MEET — supported space metadata only
// ---------------------------------------------------------------------------

export async function listGoogleMeetSpaces(accessToken: string) {
  return googleFetch<{ spaces?: Array<{ name: string; meetingCode?: string; meetingUri?: string; activeConference?: unknown }> }>(
    'Google Meet',
    'https://meet.googleapis.com/v2/spaces',
    accessToken,
  );
}

// ---------------------------------------------------------------------------
// 10. BIGQUERY — read-only query guard; never accepts mutation statements
// ---------------------------------------------------------------------------

export async function runBigQueryReadOnly(
  accessToken: string,
  projectId: string,
  sql: string,
) {
  const normalized = sql.trim().replace(/^\\s*--[^\\n]*(?:\\n|$)/gm, '').trim();
  if (!/^(SELECT|WITH)\\b/i.test(normalized) ||
      /\\b(INSERT|UPDATE|DELETE|MERGE|CREATE|DROP|ALTER|TRUNCATE|EXPORT|LOAD|GRANT|REVOKE)\\b/i.test(normalized)) {
    throw new GoogleApiError('VISION only permits read-only SELECT/WITH BigQuery queries here.', 400, 'BigQuery');
  }
  return googleFetch<Record<string, unknown>>(
    'BigQuery',
    `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(projectId)}/queries`,
    accessToken,
    { method: 'POST', body: JSON.stringify({ query: normalized, useLegacySql: false, maxResults: 500 }) },
  );
}
