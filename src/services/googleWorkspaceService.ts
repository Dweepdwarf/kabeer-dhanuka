import { clearWorkspaceAccessToken, WORKSPACE_PROJECT_ID } from '../lib/firebase';

export class WorkspaceApiError extends Error {
  status: number;
  service: string;
  needsReauth: boolean;
  chatConfigUrl?: string;

  constructor(
    message: string,
    opts: { status: number; service: string; needsReauth?: boolean; chatConfigUrl?: string },
  ) {
    super(message);
    this.name = 'WorkspaceApiError';
    this.status = opts.status;
    this.service = opts.service;
    this.needsReauth = Boolean(opts.needsReauth);
    this.chatConfigUrl = opts.chatConfigUrl;
  }
}

export const CHAT_APP_CONFIG_URL = `https://console.cloud.google.com/apis/api/chat.googleapis.com/hangouts-chat?project=${encodeURIComponent(WORKSPACE_PROJECT_ID)}`;

async function wsFetch<T>(
  service: string,
  url: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });

  if (res.status === 401) {
    clearWorkspaceAccessToken();
    throw new WorkspaceApiError(
      'Your Google session expired. Please sign in again to continue.',
      { status: 401, service, needsReauth: true },
    );
  }

  if (res.status === 204) {
    return {} as T;
  }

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
    const errObj = json?.error as { message?: string; status?: string } | undefined;
    const rawMsg = errObj?.message || `${service} request failed (HTTP ${res.status}).`;

    if (
      service === 'Chat' &&
      res.status === 404 &&
      /chat app not found|hangouts-chat|configure the app/i.test(rawMsg)
    ) {
      throw new WorkspaceApiError(rawMsg, {
        status: 404,
        service,
        chatConfigUrl: CHAT_APP_CONFIG_URL,
      });
    }

    throw new WorkspaceApiError(rawMsg, { status: res.status, service });
  }

  return (json ?? {}) as T;
}

// ============================================================================
// GOOGLE DRIVE
// ============================================================================

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  size?: string;
  webViewLink?: string;
  iconLink?: string;
}

export async function listDriveFiles(
  accessToken: string,
  options?: { query?: string; mimeType?: string; pageSize?: number },
): Promise<DriveFile[]> {
  const parts = ['trashed = false'];
  if (options?.mimeType) {
    parts.push(`mimeType = '${options.mimeType.replace(/'/g, "\\'")}'`);
  }
  if (options?.query?.trim()) {
    const safeQ = options.query.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    parts.push(`name contains '${safeQ}'`);
  }
  const params = new URLSearchParams({
    q: parts.join(' and '),
    pageSize: String(options?.pageSize ?? 25),
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,modifiedTime,size,webViewLink,iconLink)',
  });
  const data = await wsFetch<{ files?: DriveFile[] }>(
    'Drive',
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
    accessToken,
  );
  return data.files ?? [];
}

export async function createDriveFolder(accessToken: string, name: string): Promise<DriveFile> {
  return wsFetch<DriveFile>('Drive', 'https://www.googleapis.com/drive/v3/files', accessToken, {
    method: 'POST',
    body: JSON.stringify({
      name: name.trim(),
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
}

export async function deleteDriveFile(accessToken: string, fileId: string): Promise<void> {
  const safeId = encodeURIComponent(fileId.trim());
  await wsFetch<void>('Drive', `https://www.googleapis.com/drive/v3/files/${safeId}`, accessToken, {
    method: 'DELETE',
  });
}

// ============================================================================
// GOOGLE PICKER (Client-side JS widget — NO developer key)
// ============================================================================

interface GooglePickerBuilder {
  addView: (view: unknown) => GooglePickerBuilder;
  setOAuthToken: (token: string) => GooglePickerBuilder;
  setCallback: (cb: (data: GooglePickerCallbackData) => void) => GooglePickerBuilder;
  setOrigin: (origin: string) => GooglePickerBuilder;
  build: () => { setVisible: (visible: boolean) => void };
}

interface GooglePickerApi {
  picker: {
    PickerBuilder: new () => GooglePickerBuilder;
    ViewId: { DOCS: unknown };
    Action: { PICKED: string; CANCEL: string };
  };
}

interface GooglePickerCallbackData {
  action: string;
  docs?: Array<{ id: string; name: string; mimeType: string; url?: string }>;
}

declare global {
  interface Window {
    gapi?: { load: (api: string, opts: { callback: () => void; onerror?: () => void }) => void };
    google?: GooglePickerApi;
  }
}

let pickerScriptPromise: Promise<void> | null = null;

function loadGooglePickerApi(): Promise<void> {
  if (window.google?.picker) return Promise.resolve();
  if (pickerScriptPromise) return pickerScriptPromise;

  pickerScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector('script[data-google-picker-api="1"]') as HTMLScriptElement | null;
    const onGapiReady = () => {
      if (!window.gapi) {
        reject(new Error('Google API script loaded without gapi global.'));
        return;
      }
      window.gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => reject(new Error('Failed to load Google Picker module.')),
      });
    };

    if (window.gapi) {
      onGapiReady();
      return;
    }

    if (existing) {
      existing.addEventListener('load', onGapiReady, { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google API script.')), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.dataset.googlePickerApi = '1';
    script.onload = onGapiReady;
    script.onerror = () => {
      pickerScriptPromise = null;
      reject(new Error('Unable to load Google Picker script from apis.google.com.'));
    };
    document.head.appendChild(script);
  });

  return pickerScriptPromise;
}

export async function openGooglePicker(
  accessToken: string,
  onPicked: (files: Array<{ id: string; name: string; mimeType: string; url?: string }>) => void,
): Promise<void> {
  await loadGooglePickerApi();
  if (!window.google?.picker) {
    throw new Error('Google Picker is unavailable in this browser.');
  }

  const pickerOrigin =
    window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0
      ? window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1]
      : window.location.origin;

  const picker = new window.google.picker.PickerBuilder()
    .addView(window.google.picker.ViewId.DOCS)
    .setOAuthToken(accessToken)
    .setOrigin(pickerOrigin)
    .setCallback((data) => {
      if (data.action === window.google?.picker.Action.PICKED && data.docs) {
        onPicked(data.docs);
      }
    })
    .build();
  picker.setVisible(true);
}

// ============================================================================
// GMAIL
// ============================================================================

export interface GmailSummary {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
}

function getHeader(
  headers: Array<{ name?: string; value?: string }> | undefined,
  name: string,
): string {
  const match = headers?.find((h) => (h.name ?? '').toLowerCase() === name.toLowerCase());
  return match?.value ?? '';
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function listGmailMessages(
  accessToken: string,
  options?: { query?: string; maxResults?: number },
): Promise<GmailSummary[]> {
  const params = new URLSearchParams({
    maxResults: String(options?.maxResults ?? 15),
  });
  if (options?.query?.trim()) {
    params.set('q', options.query.trim());
  }
  const listData = await wsFetch<{ messages?: Array<{ id: string; threadId: string }> }>(
    'Gmail',
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
    accessToken,
  );
  const refs = listData.messages ?? [];
  if (refs.length === 0) return [];

  const details = await Promise.all(
    refs.slice(0, 15).map((ref) =>
      wsFetch<{
        id: string;
        threadId: string;
        snippet?: string;
        payload?: { headers?: Array<{ name?: string; value?: string }> };
      }>(
        'Gmail',
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(ref.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
        accessToken,
      ),
    ),
  );

  return details.map((d) => ({
    id: d.id,
    threadId: d.threadId,
    subject: getHeader(d.payload?.headers, 'Subject') || '(No subject)',
    from: getHeader(d.payload?.headers, 'From') || 'Unknown sender',
    date: getHeader(d.payload?.headers, 'Date'),
    snippet: d.snippet ?? '',
  }));
}

export async function sendGmailMessage(
  accessToken: string,
  params: { to: string; subject: string; body: string },
): Promise<{ id: string }> {
  const rawMime = [
    `To: ${params.to.trim()}`,
    `Subject: ${params.subject.trim()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    params.body,
  ].join('\r\n');

  return wsFetch<{ id: string }>(
    'Gmail',
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ raw: toBase64Url(rawMime) }),
    },
  );
}

export async function trashGmailMessage(accessToken: string, messageId: string): Promise<void> {
  await wsFetch<void>(
    'Gmail',
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId.trim())}/trash`,
    accessToken,
    { method: 'POST' },
  );
}

// ============================================================================
// GOOGLE DOCS
// ============================================================================

export interface DocDetail {
  documentId: string;
  title: string;
  plainText: string;
  endIndex: number;
}

export async function createGoogleDoc(accessToken: string, title: string): Promise<{ documentId: string; title: string }> {
  return wsFetch<{ documentId: string; title: string }>(
    'Docs',
    'https://docs.googleapis.com/v1/documents',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ title: title.trim() }),
    },
  );
}

export async function getGoogleDoc(accessToken: string, documentId: string): Promise<DocDetail> {
  const safeId = encodeURIComponent(documentId.trim());
  const data = await wsFetch<{
    documentId: string;
    title: string;
    body?: {
      content?: Array<{
        endIndex?: number;
        paragraph?: { elements?: Array<{ textRun?: { content?: string } }> };
      }>;
    };
  }>('Docs', `https://docs.googleapis.com/v1/documents/${safeId}`, accessToken);

  const chunks: string[] = [];
  let maxEnd = 1;
  for (const el of data.body?.content ?? []) {
    if (typeof el.endIndex === 'number' && el.endIndex > maxEnd) {
      maxEnd = el.endIndex;
    }
    for (const pe of el.paragraph?.elements ?? []) {
      if (pe.textRun?.content) chunks.push(pe.textRun.content);
    }
  }
  return {
    documentId: data.documentId,
    title: data.title,
    plainText: chunks.join(''),
    endIndex: Math.max(1, maxEnd - 1),
  };
}

export async function appendGoogleDocText(
  accessToken: string,
  documentId: string,
  text: string,
): Promise<void> {
  const safeId = encodeURIComponent(documentId.trim());
  const doc = await getGoogleDoc(accessToken, documentId);
  await wsFetch<unknown>(
    'Docs',
    `https://docs.googleapis.com/v1/documents/${safeId}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            insertText: {
              location: { index: doc.endIndex },
              text: `\n${text}`,
            },
          },
        ],
      }),
    },
  );
}

// ============================================================================
// GOOGLE SHEETS (Always fetch real sheet tab names — never hardcode "Sheet1")
// ============================================================================

export interface SpreadsheetMeta {
  spreadsheetId: string;
  title: string;
  sheetTitles: string[];
}

export async function createSpreadsheet(
  accessToken: string,
  title: string,
): Promise<{ spreadsheetId: string; spreadsheetUrl?: string }> {
  return wsFetch<{ spreadsheetId: string; spreadsheetUrl?: string }>(
    'Sheets',
    'https://sheets.googleapis.com/v4/spreadsheets',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ properties: { title: title.trim() } }),
    },
  );
}

export async function getSpreadsheetMeta(
  accessToken: string,
  spreadsheetId: string,
): Promise<SpreadsheetMeta> {
  const safeId = encodeURIComponent(spreadsheetId.trim());
  const data = await wsFetch<{
    spreadsheetId: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  }>(
    'Sheets',
    `https://sheets.googleapis.com/v4/spreadsheets/${safeId}?fields=spreadsheetId,properties.title,sheets.properties.title`,
    accessToken,
  );
  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title ?? 'Untitled spreadsheet',
    sheetTitles: (data.sheets ?? []).map((s) => s.properties?.title ?? '').filter(Boolean),
  };
}

export async function getSpreadsheetValues(
  accessToken: string,
  spreadsheetId: string,
  sheetTitle: string,
): Promise<string[][]> {
  const safeId = encodeURIComponent(spreadsheetId.trim());
  const safeRange = encodeURIComponent(`'${sheetTitle.replace(/'/g, "''")}'!A1:J30`);
  const data = await wsFetch<{ values?: string[][] }>(
    'Sheets',
    `https://sheets.googleapis.com/v4/spreadsheets/${safeId}/values/${safeRange}`,
    accessToken,
  );
  return data.values ?? [];
}

// ============================================================================
// GOOGLE SLIDES
// ============================================================================

export interface PresentationSummary {
  presentationId: string;
  title: string;
  slideCount: number;
  slideSnippets: string[];
}

export async function createPresentation(
  accessToken: string,
  title: string,
): Promise<{ presentationId: string; title: string }> {
  return wsFetch<{ presentationId: string; title: string }>(
    'Slides',
    'https://slides.googleapis.com/v1/presentations',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ title: title.trim() }),
    },
  );
}

export async function getPresentationSummary(
  accessToken: string,
  presentationId: string,
): Promise<PresentationSummary> {
  const safeId = encodeURIComponent(presentationId.trim());
  const data = await wsFetch<{
    presentationId: string;
    title: string;
    slides?: Array<{
      pageElements?: Array<{
        shape?: { text?: { textElements?: Array<{ textRun?: { content?: string } }> } };
      }>;
    }>;
  }>('Slides', `https://slides.googleapis.com/v1/presentations/${safeId}`, accessToken);

  const slideSnippets = (data.slides ?? []).map((slide, idx) => {
    const text = (slide.pageElements ?? [])
      .flatMap((pe) => pe.shape?.text?.textElements ?? [])
      .map((te) => te.textRun?.content ?? '')
      .join('')
      .trim();
    return text || `Slide ${idx + 1} (no text)`;
  });

  return {
    presentationId: data.presentationId,
    title: data.title,
    slideCount: data.slides?.length ?? 0,
    slideSnippets,
  };
}

// ============================================================================
// GOOGLE TASKS
// ============================================================================

export interface TaskListItem {
  id: string;
  title: string;
}

export interface GoogleTask {
  id: string;
  title: string;
  notes?: string;
  due?: string;
  status: 'needsAction' | 'completed';
}

export async function listTaskLists(accessToken: string): Promise<TaskListItem[]> {
  const data = await wsFetch<{ items?: TaskListItem[] }>(
    'Tasks',
    'https://tasks.googleapis.com/tasks/v1/users/@me/lists',
    accessToken,
  );
  return data.items ?? [];
}

export async function listTasks(accessToken: string, taskListId: string): Promise<GoogleTask[]> {
  const data = await wsFetch<{ items?: GoogleTask[] }>(
    'Tasks',
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks?showCompleted=true&maxResults=40`,
    accessToken,
  );
  return data.items ?? [];
}

export async function createTask(
  accessToken: string,
  taskListId: string,
  title: string,
  notes?: string,
): Promise<GoogleTask> {
  return wsFetch<GoogleTask>(
    'Tasks',
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ title: title.trim(), notes: notes?.trim() || undefined }),
    },
  );
}

export async function toggleTaskStatus(
  accessToken: string,
  taskListId: string,
  taskId: string,
  nextStatus: 'needsAction' | 'completed',
): Promise<GoogleTask> {
  return wsFetch<GoogleTask>(
    'Tasks',
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(taskId)}`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    },
  );
}

export async function deleteTask(
  accessToken: string,
  taskListId: string,
  taskId: string,
): Promise<void> {
  await wsFetch<void>(
    'Tasks',
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(taskId)}`,
    accessToken,
    { method: 'DELETE' },
  );
}

// ============================================================================
// GOOGLE CHAT
// ============================================================================

export interface ChatSpace {
  name: string;
  displayName?: string;
  spaceType?: string;
}

export interface ChatMessageItem {
  name: string;
  text?: string;
  createTime?: string;
  sender?: { displayName?: string; type?: string };
}

export async function listChatSpaces(accessToken: string): Promise<ChatSpace[]> {
  const data = await wsFetch<{ spaces?: ChatSpace[] }>(
    'Chat',
    'https://chat.googleapis.com/v1/spaces?pageSize=25',
    accessToken,
  );
  return data.spaces ?? [];
}

export async function listChatMessages(
  accessToken: string,
  spaceName: string,
): Promise<ChatMessageItem[]> {
  const data = await wsFetch<{ messages?: ChatMessageItem[] }>(
    'Chat',
    `https://chat.googleapis.com/v1/${spaceName}/messages?pageSize=25`,
    accessToken,
  );
  return data.messages ?? [];
}

export async function sendChatMessage(
  accessToken: string,
  spaceName: string,
  text: string,
): Promise<ChatMessageItem> {
  return wsFetch<ChatMessageItem>(
    'Chat',
    `https://chat.googleapis.com/v1/${spaceName}/messages`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ text: text.trim() }),
    },
  );
}

// ============================================================================
// GOOGLE FORMS
// ============================================================================

export interface FormDetail {
  formId: string;
  title: string;
  description?: string;
  responderUri?: string;
  questionCount: number;
  questions: string[];
}

export async function createGoogleForm(accessToken: string, title: string): Promise<{ formId: string; responderUri?: string }> {
  return wsFetch<{ formId: string; responderUri?: string }>(
    'Forms',
    'https://forms.googleapis.com/v1/forms',
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ info: { title: title.trim() } }),
    },
  );
}

export async function getGoogleForm(accessToken: string, formId: string): Promise<FormDetail> {
  const safeFormId = encodeURIComponent(formId.trim());
  const data = await wsFetch<{
    formId: string;
    info?: { title?: string; description?: string };
    responderUri?: string;
    items?: Array<{ title?: string }>;
  }>('Forms', `https://forms.googleapis.com/v1/forms/${safeFormId}`, accessToken);
  const items = data.items ?? [];
  return {
    formId: data.formId,
    title: data.info?.title ?? 'Untitled form',
    description: data.info?.description,
    responderUri: data.responderUri,
    questionCount: items.length,
    questions: items.map((i) => i.title || '(Untitled item)'),
  };
}

export async function listFormResponsesCount(accessToken: string, formId: string): Promise<number> {
  const safeFormId = encodeURIComponent(formId.trim());
  const data = await wsFetch<{ responses?: unknown[] }>(
    'Forms',
    `https://forms.googleapis.com/v1/forms/${safeFormId}/responses`,
    accessToken,
  );
  return data.responses?.length ?? 0;
}

// ============================================================================
// GOOGLE MEET
// ============================================================================

export interface MeetSpace {
  name: string;
  meetingUri?: string;
  meetingCode?: string;
}

export async function createMeetSpace(accessToken: string): Promise<MeetSpace> {
  return wsFetch<MeetSpace>('Meet', 'https://meet.googleapis.com/v2/spaces', accessToken, {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export async function getMeetSpace(accessToken: string, spaceIdOrCode: string): Promise<MeetSpace> {
  const clean = spaceIdOrCode.trim().replace(/^spaces\//, '');
  return wsFetch<MeetSpace>(
    'Meet',
    `https://meet.googleapis.com/v2/spaces/${encodeURIComponent(clean)}`,
    accessToken,
  );
}

// ============================================================================
// GOOGLE CONTACTS (People API)
// ============================================================================

export interface ContactItem {
  resourceName: string;
  name: string;
  email: string;
  phone: string;
}

export async function listContacts(accessToken: string): Promise<ContactItem[]> {
  const data = await wsFetch<{
    connections?: Array<{
      resourceName: string;
      names?: Array<{ displayName?: string }>;
      emailAddresses?: Array<{ value?: string }>;
      phoneNumbers?: Array<{ value?: string }>;
    }>;
  }>(
    'Contacts',
    'https://people.googleapis.com/v1/people/me/connections?personFields=names,emailAddresses,phoneNumbers&pageSize=40',
    accessToken,
  );

  return (data.connections ?? []).map((c) => ({
    resourceName: c.resourceName,
    name: c.names?.[0]?.displayName || '(No name)',
    email: c.emailAddresses?.[0]?.value || '',
    phone: c.phoneNumbers?.[0]?.value || '',
  }));
}

export async function createContact(
  accessToken: string,
  params: { givenName: string; familyName?: string; email?: string; phone?: string },
): Promise<ContactItem> {
  const body: Record<string, unknown> = {
    names: [{ givenName: params.givenName.trim(), familyName: params.familyName?.trim() || '' }],
  };
  if (params.email?.trim()) {
    body.emailAddresses = [{ value: params.email.trim() }];
  }
  if (params.phone?.trim()) {
    body.phoneNumbers = [{ value: params.phone.trim() }];
  }
  const c = await wsFetch<{
    resourceName: string;
    names?: Array<{ displayName?: string }>;
    emailAddresses?: Array<{ value?: string }>;
    phoneNumbers?: Array<{ value?: string }>;
  }>('Contacts', 'https://people.googleapis.com/v1/people:createContact', accessToken, {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return {
    resourceName: c.resourceName,
    name: c.names?.[0]?.displayName || params.givenName.trim(),
    email: c.emailAddresses?.[0]?.value || params.email?.trim() || '',
    phone: c.phoneNumbers?.[0]?.value || params.phone?.trim() || '',
  };
}

// ============================================================================
// GOOGLE CLASSROOM
// ============================================================================

export interface ClassroomCourse {
  id: string;
  name: string;
  section?: string;
  alternateLink?: string;
  courseState?: string;
}

export interface ClassroomCourseWork {
  id: string;
  title: string;
  state?: string;
  alternateLink?: string;
}

export interface ClassroomAnnouncement {
  id: string;
  text: string;
  creationTime?: string;
}

export async function listClassroomCourses(accessToken: string): Promise<ClassroomCourse[]> {
  const data = await wsFetch<{ courses?: ClassroomCourse[] }>(
    'Classroom',
    'https://classroom.googleapis.com/v1/courses?pageSize=25',
    accessToken,
  );
  return data.courses ?? [];
}

export async function listClassroomDetails(
  accessToken: string,
  courseId: string,
): Promise<{ courseWork: ClassroomCourseWork[]; announcements: ClassroomAnnouncement[] }> {
  const safeId = encodeURIComponent(courseId.trim());
  const [cw, ann] = await Promise.all([
    wsFetch<{ courseWork?: ClassroomCourseWork[] }>(
      'Classroom',
      `https://classroom.googleapis.com/v1/courses/${safeId}/courseWork?pageSize=15`,
      accessToken,
    ).catch(() => ({ courseWork: [] })),
    wsFetch<{ announcements?: ClassroomAnnouncement[] }>(
      'Classroom',
      `https://classroom.googleapis.com/v1/courses/${safeId}/announcements?pageSize=15`,
      accessToken,
    ).catch(() => ({ announcements: [] })),
  ]);
  return {
    courseWork: cw.courseWork ?? [],
    announcements: ann.announcements ?? [],
  };
}
