import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  BookOpen,
  CheckSquare,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  HardDrive,
  Info,
  Loader2,
  LogOut,
  Mail,
  MessageSquare,
  MousePointerClick,
  Plus,
  Presentation,
  RefreshCw,
  Search,
  Send,
  StickyNote,
  Trash2,
  UserPlus,
  Users,
  Video,
  ClipboardList,
  AlertCircle,
  Check,
  Copy,
} from 'lucide-react';
import {
  getWorkspaceAccessToken,
  googleWorkspaceSignIn,
  initWorkspaceAuth,
  logOut,
  WORKSPACE_PROJECT_ID,
} from '../lib/firebase';
import {
  appendGoogleDocText,
  CHAT_APP_CONFIG_URL,
  createContact,
  createDriveFolder,
  createGoogleDoc,
  createGoogleForm,
  createMeetSpace,
  createPresentation,
  createSpreadsheet,
  createTask,
  deleteDriveFile,
  deleteTask,
  getGoogleDoc,
  getGoogleForm,
  getMeetSpace,
  getPresentationSummary,
  getSpreadsheetMeta,
  getSpreadsheetValues,
  listChatMessages,
  listChatSpaces,
  listClassroomCourses,
  listClassroomDetails,
  listContacts,
  listDriveFiles,
  listFormResponsesCount,
  listGmailMessages,
  listTaskLists,
  listTasks,
  openGooglePicker,
  sendChatMessage,
  sendGmailMessage,
  toggleTaskStatus,
  trashGmailMessage,
  WorkspaceApiError,
  type ChatMessageItem,
  type ChatSpace,
  type ClassroomAnnouncement,
  type ClassroomCourse,
  type ClassroomCourseWork,
  type ContactItem,
  type DocDetail,
  type DriveFile,
  type FormDetail,
  type GmailSummary,
  type GoogleTask,
  type MeetSpace,
  type PresentationSummary,
  type SpreadsheetMeta,
  type TaskListItem,
} from '../services/googleWorkspaceService';
import { GoogleSignInButton } from './GoogleSignInButton';
import {
  WorkspaceConfirmModal,
  type ConfirmDialogRequest,
} from './WorkspaceConfirmModal';

type WorkspaceTab =
  | 'drive'
  | 'gmail'
  | 'docs'
  | 'sheets'
  | 'slides'
  | 'tasks'
  | 'chat'
  | 'forms'
  | 'keep'
  | 'meet'
  | 'contacts'
  | 'classroom';

const WORKSPACE_TABS: Array<{
  key: WorkspaceTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'drive', label: 'Drive & Picker', icon: HardDrive },
  { key: 'gmail', label: 'Gmail', icon: Mail },
  { key: 'docs', label: 'Docs', icon: FileText },
  { key: 'sheets', label: 'Sheets', icon: FileSpreadsheet },
  { key: 'slides', label: 'Slides', icon: Presentation },
  { key: 'tasks', label: 'Tasks', icon: CheckSquare },
  { key: 'chat', label: 'Chat', icon: MessageSquare },
  { key: 'forms', label: 'Forms', icon: ClipboardList },
  { key: 'keep', label: 'Keep', icon: StickyNote },
  { key: 'meet', label: 'Meet', icon: Video },
  { key: 'contacts', label: 'Contacts', icon: Users },
  { key: 'classroom', label: 'Classroom', icon: BookOpen },
];

const SkeletonRows: React.FC<{ count?: number }> = ({ count = 4 }) => (
  <div className="space-y-2.5 animate-pulse" aria-busy="true" aria-label="Loading">
    {Array.from({ length: count }).map((_, idx) => (
      <div
        key={idx}
        className="h-14 rounded-xl border border-white/[0.05] bg-white/[0.03]"
      />
    ))}
  </div>
);

const EmptyState: React.FC<{ label: string; detail?: string }> = ({ label, detail }) => (
  <div className="rounded-2xl border border-dashed border-white/[0.09] bg-[#08080B] px-6 py-12 text-center">
    <p className="text-[13px] font-medium text-[#C4C4CE]">{label}</p>
    {detail && <p className="mt-1 text-[12px] text-[#6E6E7A]">{detail}</p>}
  </div>
);

function formatDate(iso?: string): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const WorkspaceHubPanel: React.FC = () => {
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);

  const [tab, setTab] = useState<WorkspaceTab>('drive');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chatConfigUrl, setChatConfigUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmDialogRequest | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Service states (strictly populated from real API responses)
  const [driveQuery, setDriveQuery] = useState('');
  const [driveFiles, setDriveFiles] = useState<DriveFile[]>([]);
  const [pickedFiles, setPickedFiles] = useState<Array<{ id: string; name: string; mimeType: string; url?: string }>>([]);
  const [newFolderName, setNewFolderName] = useState('');

  const [gmailQuery, setGmailQuery] = useState('');
  const [messages, setMessages] = useState<GmailSummary[]>([]);
  const [composeOpen, setComposeOpen] = useState(false);
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');

  const [docsList, setDocsList] = useState<DriveFile[]>([]);
  const [selectedDoc, setSelectedDoc] = useState<DocDetail | null>(null);
  const [newDocTitle, setNewDocTitle] = useState('');
  const [appendDocInput, setAppendDocInput] = useState('');

  const [sheetsList, setSheetsList] = useState<DriveFile[]>([]);
  const [sheetMeta, setSheetMeta] = useState<SpreadsheetMeta | null>(null);
  const [selectedSheetTab, setSelectedSheetTab] = useState<string>('');
  const [sheetValues, setSheetValues] = useState<string[][]>([]);
  const [newSheetTitle, setNewSheetTitle] = useState('');

  const [slidesList, setSlidesList] = useState<DriveFile[]>([]);
  const [selectedDeck, setSelectedDeck] = useState<PresentationSummary | null>(null);
  const [newDeckTitle, setNewDeckTitle] = useState('');

  const [taskLists, setTaskLists] = useState<TaskListItem[]>([]);
  const [selectedTaskListId, setSelectedTaskListId] = useState('');
  const [tasks, setTasks] = useState<GoogleTask[]>([]);
  const [newTaskTitle, setNewTaskTitle] = useState('');

  const [chatSpaces, setChatSpaces] = useState<ChatSpace[]>([]);
  const [selectedSpace, setSelectedSpace] = useState<ChatSpace | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessageItem[]>([]);
  const [newChatText, setNewChatText] = useState('');

  const [formsList, setFormsList] = useState<DriveFile[]>([]);
  const [selectedForm, setSelectedForm] = useState<FormDetail | null>(null);
  const [formResponsesCount, setFormResponsesCount] = useState<number | null>(null);
  const [newFormTitle, setNewFormTitle] = useState('');

  const [meetSpaces, setMeetSpaces] = useState<MeetSpace[]>([]);
  const [lookupMeetCode, setLookupMeetCode] = useState('');
  const [copiedUri, setCopiedUri] = useState<string | null>(null);

  const [contacts, setContacts] = useState<ContactItem[]>([]);
  const [contactGiven, setContactGiven] = useState('');
  const [contactFamily, setContactFamily] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');

  const [courses, setCourses] = useState<ClassroomCourse[]>([]);
  const [selectedCourse, setSelectedCourse] = useState<ClassroomCourse | null>(null);
  const [courseWork, setCourseWork] = useState<ClassroomCourseWork[]>([]);
  const [announcements, setAnnouncements] = useState<ClassroomAnnouncement[]>([]);

  useEffect(() => {
    const existingToken = getWorkspaceAccessToken();
    const unsubscribe = initWorkspaceAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        if (!existingToken) {
          setUser(null);
          setToken(null);
          setNeedsAuth(true);
        }
        setIsCheckingAuth(false);
      },
    );
    return unsubscribe;
  }, []);

  const handleApiError = useCallback((err: unknown) => {
    if (err instanceof WorkspaceApiError) {
      if (err.needsReauth) {
        setToken(null);
        setNeedsAuth(true);
        setAuthNotice(err.message);
        return;
      }
      if (err.chatConfigUrl) {
        setChatConfigUrl(err.chatConfigUrl);
      }
      setError(err.message);
      return;
    }
    setError(err instanceof Error ? err.message : 'Workspace request failed.');
  }, []);

  const handleSignIn = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    setError(null);
    try {
      const result = await googleWorkspaceSignIn();
      setUser(result.user);
      setToken(result.accessToken);
      setNeedsAuth(false);
    } catch (err) {
      setAuthNotice(
        err instanceof Error
          ? err.message
          : 'Sign-in was cancelled or blocked. Please allow pop-ups and try again.',
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleSignOut = async () => {
    await logOut();
    setUser(null);
    setToken(null);
    setNeedsAuth(true);
    setDriveFiles([]);
    setMessages([]);
    setDocsList([]);
    setSheetsList([]);
    setSlidesList([]);
    setTaskLists([]);
    setTasks([]);
    setChatSpaces([]);
    setChatMessages([]);
    setFormsList([]);
    setMeetSpaces([]);
    setContacts([]);
    setCourses([]);
    setNotice(null);
    setError(null);
  };

  const loadActiveTab = useCallback(
    async (activeTab: WorkspaceTab, accessToken: string) => {
      if (activeTab === 'keep' || activeTab === 'meet') {
        setError(null);
        setChatConfigUrl(null);
        return;
      }
      setLoading(true);
      setError(null);
      setChatConfigUrl(null);
      try {
        if (activeTab === 'drive') {
          setDriveFiles(await listDriveFiles(accessToken, { query: driveQuery }));
        } else if (activeTab === 'gmail') {
          setMessages(await listGmailMessages(accessToken, { query: gmailQuery }));
        } else if (activeTab === 'docs') {
          setDocsList(
            await listDriveFiles(accessToken, {
              mimeType: 'application/vnd.google-apps.document',
            }),
          );
        } else if (activeTab === 'sheets') {
          setSheetsList(
            await listDriveFiles(accessToken, {
              mimeType: 'application/vnd.google-apps.spreadsheet',
            }),
          );
        } else if (activeTab === 'slides') {
          setSlidesList(
            await listDriveFiles(accessToken, {
              mimeType: 'application/vnd.google-apps.presentation',
            }),
          );
        } else if (activeTab === 'tasks') {
          const lists = await listTaskLists(accessToken);
          setTaskLists(lists);
          const listId = selectedTaskListId || lists[0]?.id || '';
          if (listId) {
            setSelectedTaskListId(listId);
            setTasks(await listTasks(accessToken, listId));
          } else {
            setTasks([]);
          }
        } else if (activeTab === 'chat') {
          const spaces = await listChatSpaces(accessToken);
          setChatSpaces(spaces);
        } else if (activeTab === 'forms') {
          setFormsList(
            await listDriveFiles(accessToken, {
              mimeType: 'application/vnd.google-apps.form',
            }),
          );
        } else if (activeTab === 'contacts') {
          setContacts(await listContacts(accessToken));
        } else if (activeTab === 'classroom') {
          setCourses(await listClassroomCourses(accessToken));
        }
      } catch (err) {
        handleApiError(err);
      } finally {
        setLoading(false);
      }
    },
    [driveQuery, gmailQuery, handleApiError, selectedTaskListId],
  );

  useEffect(() => {
    if (!needsAuth && token) {
      void loadActiveTab(tab, token);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, needsAuth, token]);

  const executeConfirmedAction = async () => {
    if (!confirmRequest) return;
    setConfirmBusy(true);
    setError(null);
    setNotice(null);
    try {
      await confirmRequest.onConfirm();
      setConfirmRequest(null);
    } catch (err) {
      setConfirmRequest(null);
      handleApiError(err);
    } finally {
      setConfirmBusy(false);
    }
  };

  if (isCheckingAuth) {
    return (
      <div className="flex h-full items-center justify-center bg-[#050507] text-[13px] text-[#8B8B96]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#A78BFA]" />
        Checking Google session…
      </div>
    );
  }

  if (needsAuth || !token) {
    return (
      <div className="flex h-full items-center justify-center overflow-y-auto bg-[#050507] p-6">
        <div className="w-full max-w-2xl rounded-3xl border border-white/[0.08] bg-[#0B0B0F] p-8 shadow-2xl sm:p-10">
          <div className="text-[11px] font-medium uppercase tracking-[0.2em] text-[#A78BFA]">
            Google Workspace Hub
          </div>
          <h1 className="mt-2 text-[26px] font-medium tracking-tight text-[#F2F2F5]">
            Connect your Google Workspace
          </h1>
          <p className="mt-3 text-[13.5px] leading-relaxed text-[#A1A1AA]">
            Sign in with Google to browse and manage your real Drive files, Gmail inbox, Docs, Sheets, Slides, Tasks, Chat spaces, Forms, Meet rooms, Contacts, and Classroom courses right inside JARVIS. Every change or deletion asks for your confirmation first.
          </p>

          <div className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {WORKSPACE_TABS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.key}
                  className="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-[#08080B] px-3 py-2 text-[12px] text-[#C4C4CE]"
                >
                  <Icon className="h-3.5 w-3.5 shrink-0 text-[#A78BFA]" />
                  <span className="truncate">{item.label}</span>
                </div>
              );
            })}
          </div>

          <div className="mt-7 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
            <GoogleSignInButton onClick={() => void handleSignIn()} loading={isLoggingIn} />
            <span className="text-[11.5px] text-[#6E6E7A]">
              Access tokens stay strictly in memory for this tab.
            </span>
          </div>

          {authNotice && (
            <div
              role="alert"
              className="mt-5 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-[12px] text-amber-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{authNotice}</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#050507] text-[#F2F2F5]">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] bg-[#07070A] px-5 py-4 sm:px-7">
        <div>
          <h1 className="text-[17px] font-medium text-[#F2F2F5]">Google Workspace</h1>
          <p className="text-[12px] text-[#7A7A86]">
            Signed in as <span className="text-[#C4C4CE]">{user?.email ?? 'Google user'}</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadActiveTab(tab, token)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#14141B] px-3 py-1.5 text-[12px] text-[#D4D4DC] hover:border-white/[0.2] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] px-3 py-1.5 text-[12px] text-[#8B8B96] hover:bg-white/[0.04] hover:text-[#F2F2F5]"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </header>

      {/* Service tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-white/[0.06] bg-[#07070A]/60 px-4 py-2 sm:px-6">
        {WORKSPACE_TABS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setError(null);
                setNotice(null);
                setChatConfigUrl(null);
                setTab(item.key);
              }}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#161622] text-[#EDE9FE]'
                  : 'text-[#8B8B96] hover:bg-white/[0.03] hover:text-[#D4D4DC]'
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? 'text-[#A78BFA]' : 'text-[#5C5C66]'}`} />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Main scrollable content */}
      <div className="flex-1 overflow-y-auto px-5 py-6 sm:px-7">
        <div className="mx-auto max-w-5xl space-y-5">
          {notice && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-950/20 px-4 py-2.5 text-[12px] text-emerald-200">
              <Check className="h-3.5 w-3.5 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-xl border border-red-500/30 bg-red-950/20 px-4 py-3 text-[12.5px] text-red-200 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p>{error}</p>
                  {chatConfigUrl && (
                    <a
                      href={chatConfigUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-flex items-center gap-1 font-medium text-[#EDE9FE] underline"
                    >
                      Configure Google Chat app in Cloud Console
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadActiveTab(tab, token)}
                className="shrink-0 rounded-lg border border-red-400/30 px-3 py-1 text-[11.5px] text-red-100 hover:bg-red-500/10"
              >
                Retry
              </button>
            </div>
          )}

          {/* DRIVE & PICKER */}
          {tab === 'drive' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5C5C66]" />
                  <input
                    type="text"
                    value={driveQuery}
                    onChange={(e) => setDriveQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void loadActiveTab('drive', token);
                    }}
                    placeholder="Search Drive files…"
                    className="w-full rounded-xl border border-white/[0.08] bg-[#0B0B0F] py-2 pl-9 pr-3 text-[13px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void loadActiveTab('drive', token)}
                  className="rounded-xl border border-white/[0.1] bg-[#14141B] px-3.5 py-2 text-[12px] text-[#E4E4EA] hover:border-white/[0.2]"
                >
                  Search
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void openGooglePicker(token, (docs) => {
                      setPickedFiles(docs);
                      setNotice(`Picked ${docs.length} file(s) using Google Picker.`);
                    }).catch(handleApiError);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#7C3AED]/45 bg-[#7C3AED]/15 px-3.5 py-2 text-[12px] font-medium text-[#EDE9FE] hover:bg-[#7C3AED]/25"
                >
                  <MousePointerClick className="h-3.5 w-3.5" />
                  Open Picker
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-3">
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="New folder name…"
                  className="flex-1 min-w-[180px] rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none"
                />
                <button
                  type="button"
                  disabled={!newFolderName.trim()}
                  onClick={() => {
                    const folderName = newFolderName.trim();
                    setConfirmRequest({
                      title: 'Create Drive folder?',
                      description: `Create a new folder named "${folderName}" in Google Drive?`,
                      confirmLabel: 'Create folder',
                      onConfirm: async () => {
                        await createDriveFolder(token, folderName);
                        setNewFolderName('');
                        setNotice(`Created folder "${folderName}".`);
                        await loadActiveTab('drive', token);
                      },
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3 py-1.5 text-[12px] font-medium text-[#050507] hover:bg-white disabled:opacity-40"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  New Folder
                </button>
              </div>

              {pickedFiles.length > 0 && (
                <div className="rounded-2xl border border-[#7C3AED]/30 bg-[#7C3AED]/[0.06] p-4 space-y-2">
                  <div className="text-[12px] font-medium text-[#EDE9FE]">
                    Selected via Google Picker ({pickedFiles.length})
                  </div>
                  <div className="space-y-1.5">
                    {pickedFiles.map((f) => (
                      <div key={f.id} className="flex items-center justify-between text-[12.5px] text-[#D4D4DC]">
                        <span className="truncate">{f.name}</span>
                        {f.url && (
                          <a href={f.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[#A78BFA] hover:underline">
                            Open <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {loading ? (
                <SkeletonRows />
              ) : driveFiles.length === 0 ? (
                <EmptyState label="No Drive files found" detail="Try another search query or create a folder." />
              ) : (
                <div className="space-y-2">
                  {driveFiles.map((file) => (
                    <div
                      key={file.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0B0B0F] px-4 py-3"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-[#F2F2F5]">{file.name}</div>
                        <div className="text-[11px] text-[#6E6E7A]">
                          {file.mimeType.replace('application/vnd.google-apps.', 'Google ')}
                          {file.modifiedTime ? ` · Updated ${formatDate(file.modifiedTime)}` : ''}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {file.webViewLink && (
                          <a
                            href={file.webViewLink}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] px-2.5 py-1.5 text-[11.5px] text-[#C4C4CE] hover:border-white/[0.2]"
                          >
                            Open <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmRequest({
                              title: 'Delete file from Google Drive?',
                              description: `Permanently delete "${file.name}" from Google Drive? This action cannot be undone.`,
                              details: [`File ID: ${file.id}`],
                              confirmLabel: 'Delete',
                              destructive: true,
                              onConfirm: async () => {
                                await deleteDriveFile(token, file.id);
                                setNotice(`Deleted "${file.name}".`);
                                await loadActiveTab('drive', token);
                              },
                            });
                          }}
                          aria-label={`Delete ${file.name}`}
                          className="rounded-lg border border-red-500/20 p-1.5 text-red-300 hover:bg-red-950/30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* GMAIL */}
          {tab === 'gmail' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#5C5C66]" />
                  <input
                    type="text"
                    value={gmailQuery}
                    onChange={(e) => setGmailQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void loadActiveTab('gmail', token);
                    }}
                    placeholder="Search Gmail (e.g., from:alice is:unread)…"
                    className="w-full rounded-xl border border-white/[0.08] bg-[#0B0B0F] py-2 pl-9 pr-3 text-[13px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void loadActiveTab('gmail', token)}
                  className="rounded-xl border border-white/[0.1] bg-[#14141B] px-3.5 py-2 text-[12px] text-[#E4E4EA]"
                >
                  Search
                </button>
                <button
                  type="button"
                  onClick={() => setComposeOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#F2F2F5] px-3.5 py-2 text-[12px] font-medium text-[#050507] hover:bg-white"
                >
                  <Send className="h-3.5 w-3.5" />
                  Compose
                </button>
              </div>

              {composeOpen && (
                <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0B0B0F] p-5">
                  <div className="text-[13px] font-medium text-[#F2F2F5]">New Email</div>
                  <input
                    type="email"
                    value={emailTo}
                    onChange={(e) => setEmailTo(e.target.value)}
                    placeholder="To (recipient@example.com)"
                    className="w-full rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-2 text-[13px] text-[#F2F2F5] outline-none"
                  />
                  <input
                    type="text"
                    value={emailSubject}
                    onChange={(e) => setEmailSubject(e.target.value)}
                    placeholder="Subject"
                    className="w-full rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-2 text-[13px] text-[#F2F2F5] outline-none"
                  />
                  <textarea
                    rows={4}
                    value={emailBody}
                    onChange={(e) => setEmailBody(e.target.value)}
                    placeholder="Message body…"
                    className="w-full rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-2 text-[13px] text-[#F2F2F5] outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setComposeOpen(false)}
                      className="rounded-lg border border-white/[0.1] px-3.5 py-1.5 text-[12px] text-[#A1A1AA]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={!emailTo.trim() || !emailSubject.trim()}
                      onClick={() => {
                        setConfirmRequest({
                          title: 'Send email?',
                          description: `Send this email from your Gmail account (${user?.email ?? 'you'})?`,
                          details: [`To: ${emailTo.trim()}`, `Subject: ${emailSubject.trim()}`],
                          confirmLabel: 'Send email',
                          onConfirm: async () => {
                            await sendGmailMessage(token, {
                              to: emailTo,
                              subject: emailSubject,
                              body: emailBody,
                            });
                            setEmailTo('');
                            setEmailSubject('');
                            setEmailBody('');
                            setComposeOpen(false);
                            setNotice('Email sent via Gmail.');
                            await loadActiveTab('gmail', token);
                          },
                        });
                      }}
                      className="rounded-lg bg-[#F2F2F5] px-4 py-1.5 text-[12px] font-medium text-[#050507] disabled:opacity-40"
                    >
                      Review &amp; Send
                    </button>
                  </div>
                </div>
              )}

              {loading ? (
                <SkeletonRows />
              ) : messages.length === 0 ? (
                <EmptyState label="No messages found" detail="Your inbox returned no matching messages." />
              ) : (
                <div className="space-y-2">
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0B0B0F] px-4 py-3"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-[#F2F2F5]">{msg.subject}</div>
                        <div className="truncate text-[11.5px] text-[#A1A1AA]">{msg.from}</div>
                        <p className="mt-1 line-clamp-2 text-[12px] text-[#6E6E7A]">{msg.snippet}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmRequest({
                            title: 'Move email to Trash?',
                            description: `Move "${msg.subject}" from ${msg.from} to Gmail Trash?`,
                            confirmLabel: 'Move to Trash',
                            destructive: true,
                            onConfirm: async () => {
                              await trashGmailMessage(token, msg.id);
                              setNotice(`Moved "${msg.subject}" to Trash.`);
                              await loadActiveTab('gmail', token);
                            },
                          });
                        }}
                        aria-label="Move to trash"
                        className="shrink-0 rounded-lg border border-red-500/20 p-1.5 text-red-300 hover:bg-red-950/30"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* DOCS */}
          {tab === 'docs' && (
            <section className="space-y-4">
              <div className="flex flex-wrap gap-2 rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-3">
                <input
                  type="text"
                  value={newDocTitle}
                  onChange={(e) => setNewDocTitle(e.target.value)}
                  placeholder="New Google Doc title…"
                  className="flex-1 min-w-[200px] rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none"
                />
                <button
                  type="button"
                  disabled={!newDocTitle.trim()}
                  onClick={() => {
                    const title = newDocTitle.trim();
                    setConfirmRequest({
                      title: 'Create Google Doc?',
                      description: `Create a new Google Doc titled "${title}"?`,
                      confirmLabel: 'Create Doc',
                      onConfirm: async () => {
                        const created = await createGoogleDoc(token, title);
                        setNewDocTitle('');
                        setNotice(`Created Doc "${created.title}".`);
                        await loadActiveTab('docs', token);
                        setSelectedDoc(await getGoogleDoc(token, created.documentId));
                      },
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3.5 py-1.5 text-[12px] font-medium text-[#050507] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create Doc
                </button>
              </div>

              {loading ? (
                <SkeletonRows />
              ) : docsList.length === 0 ? (
                <EmptyState label="No Google Docs found" />
              ) : (
                <div className="grid gap-4 md:grid-cols-[1fr_1.3fr]">
                  <div className="space-y-2">
                    {docsList.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          void getGoogleDoc(token, d.id).then(setSelectedDoc).catch(handleApiError);
                        }}
                        className={`flex w-full flex-col rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                          selectedDoc?.documentId === d.id
                            ? 'border-[#7C3AED]/50 bg-[#141422]'
                            : 'border-white/[0.06] bg-[#0B0B0F] hover:border-white/[0.15]'
                        }`}
                      >
                        <span className="truncate text-[13px] font-medium text-[#F2F2F5]">{d.name}</span>
                        <span className="text-[11px] text-[#6E6E7A]">{formatDate(d.modifiedTime)}</span>
                      </button>
                    ))}
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-3">
                    {selectedDoc ? (
                      <>
                        <div className="text-[14px] font-medium text-[#F2F2F5]">{selectedDoc.title}</div>
                        <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl border border-white/[0.06] bg-[#08080B] p-3 text-[12px] text-[#C4C4CE]">
                          {selectedDoc.plainText.trim() || '(Empty document)'}
                        </pre>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={appendDocInput}
                            onChange={(e) => setAppendDocInput(e.target.value)}
                            placeholder="Text to append…"
                            className="flex-1 rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none"
                          />
                          <button
                            type="button"
                            disabled={!appendDocInput.trim()}
                            onClick={() => {
                              const docId = selectedDoc.documentId;
                              const title = selectedDoc.title;
                              const snippet = appendDocInput.trim();
                              setConfirmRequest({
                                title: `Append text to "${title}"?`,
                                description: 'This updates the contents of your Google Doc.',
                                details: [snippet.slice(0, 140)],
                                confirmLabel: 'Append',
                                onConfirm: async () => {
                                  await appendGoogleDocText(token, docId, snippet);
                                  setAppendDocInput('');
                                  setSelectedDoc(await getGoogleDoc(token, docId));
                                  setNotice(`Appended text to "${title}".`);
                                },
                              });
                            }}
                            className="rounded-lg bg-[#F2F2F5] px-3.5 py-1.5 text-[12px] font-medium text-[#050507] disabled:opacity-40"
                          >
                            Append
                          </button>
                        </div>
                      </>
                    ) : (
                      <EmptyState label="Select a document to preview" />
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* SHEETS */}
          {tab === 'sheets' && (
            <section className="space-y-4">
              <div className="flex flex-wrap gap-2 rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-3">
                <input
                  type="text"
                  value={newSheetTitle}
                  onChange={(e) => setNewSheetTitle(e.target.value)}
                  placeholder="New spreadsheet title…"
                  className="flex-1 min-w-[200px] rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none"
                />
                <button
                  type="button"
                  disabled={!newSheetTitle.trim()}
                  onClick={() => {
                    const title = newSheetTitle.trim();
                    setConfirmRequest({
                      title: 'Create Google Sheet?',
                      description: `Create a new spreadsheet titled "${title}"?`,
                      confirmLabel: 'Create Sheet',
                      onConfirm: async () => {
                        await createSpreadsheet(token, title);
                        setNewSheetTitle('');
                        setNotice(`Created spreadsheet "${title}".`);
                        await loadActiveTab('sheets', token);
                      },
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3.5 py-1.5 text-[12px] font-medium text-[#050507] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create Sheet
                </button>
              </div>

              {loading ? (
                <SkeletonRows />
              ) : sheetsList.length === 0 ? (
                <EmptyState label="No spreadsheets found" />
              ) : (
                <div className="grid gap-4 md:grid-cols-[1fr_1.4fr]">
                  <div className="space-y-2">
                    {sheetsList.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          void (async () => {
                            const meta = await getSpreadsheetMeta(token, s.id);
                            setSheetMeta(meta);
                            const firstTab = meta.sheetTitles[0] ?? '';
                            setSelectedSheetTab(firstTab);
                            if (firstTab) {
                              setSheetValues(await getSpreadsheetValues(token, s.id, firstTab));
                            } else {
                              setSheetValues([]);
                            }
                          })().catch(handleApiError);
                        }}
                        className={`flex w-full flex-col rounded-xl border px-3.5 py-2.5 text-left ${
                          sheetMeta?.spreadsheetId === s.id
                            ? 'border-[#7C3AED]/50 bg-[#141422]'
                            : 'border-white/[0.06] bg-[#0B0B0F] hover:border-white/[0.15]'
                        }`}
                      >
                        <span className="truncate text-[13px] font-medium text-[#F2F2F5]">{s.name}</span>
                        <span className="text-[11px] text-[#6E6E7A]">{formatDate(s.modifiedTime)}</span>
                      </button>
                    ))}
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-3 overflow-x-auto">
                    {sheetMeta ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[14px] font-medium text-[#F2F2F5]">{sheetMeta.title}</span>
                          {sheetMeta.sheetTitles.length > 0 && (
                            <select
                              value={selectedSheetTab}
                              onChange={(e) => {
                                const nextTab = e.target.value;
                                setSelectedSheetTab(nextTab);
                                void getSpreadsheetValues(token, sheetMeta.spreadsheetId, nextTab)
                                  .then(setSheetValues)
                                  .catch(handleApiError);
                              }}
                              className="rounded-lg border border-white/[0.1] bg-[#14141B] px-2.5 py-1 text-[12px] text-[#F2F2F5]"
                            >
                              {sheetMeta.sheetTitles.map((t) => (
                                <option key={t} value={t}>
                                  {t}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                        {sheetValues.length === 0 ? (
                          <EmptyState label="No rows in this sheet tab" />
                        ) : (
                          <table className="w-full border-collapse text-left text-[12px]">
                            <tbody>
                              {sheetValues.map((row, ri) => (
                                <tr key={ri} className="border-b border-white/[0.05]">
                                  {row.map((cell, ci) => (
                                    <td key={ci} className="px-2 py-1.5 text-[#C4C4CE]">
                                      {cell}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </>
                    ) : (
                      <EmptyState label="Select a spreadsheet to inspect real tab data" />
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* SLIDES */}
          {tab === 'slides' && (
            <section className="space-y-4">
              <div className="flex flex-wrap gap-2 rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-3">
                <input
                  type="text"
                  value={newDeckTitle}
                  onChange={(e) => setNewDeckTitle(e.target.value)}
                  placeholder="New presentation title…"
                  className="flex-1 min-w-[200px] rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none"
                />
                <button
                  type="button"
                  disabled={!newDeckTitle.trim()}
                  onClick={() => {
                    const title = newDeckTitle.trim();
                    setConfirmRequest({
                      title: 'Create presentation?',
                      description: `Create a new Google Slides deck titled "${title}"?`,
                      confirmLabel: 'Create Slides',
                      onConfirm: async () => {
                        await createPresentation(token, title);
                        setNewDeckTitle('');
                        setNotice(`Created presentation "${title}".`);
                        await loadActiveTab('slides', token);
                      },
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3.5 py-1.5 text-[12px] font-medium text-[#050507] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create Deck
                </button>
              </div>
              {loading ? (
                <SkeletonRows />
              ) : slidesList.length === 0 ? (
                <EmptyState label="No presentations found" />
              ) : (
                <div className="grid gap-4 md:grid-cols-[1fr_1.3fr]">
                  <div className="space-y-2">
                    {slidesList.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          void getPresentationSummary(token, p.id).then(setSelectedDeck).catch(handleApiError);
                        }}
                        className={`flex w-full flex-col rounded-xl border px-3.5 py-2.5 text-left ${
                          selectedDeck?.presentationId === p.id
                            ? 'border-[#7C3AED]/50 bg-[#141422]'
                            : 'border-white/[0.06] bg-[#0B0B0F] hover:border-white/[0.15]'
                        }`}
                      >
                        <span className="truncate text-[13px] font-medium text-[#F2F2F5]">{p.name}</span>
                        <span className="text-[11px] text-[#6E6E7A]">{formatDate(p.modifiedTime)}</span>
                      </button>
                    ))}
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-2.5">
                    {selectedDeck ? (
                      <>
                        <div className="text-[14px] font-medium text-[#F2F2F5]">
                          {selectedDeck.title} ({selectedDeck.slideCount} slides)
                        </div>
                        {selectedDeck.slideSnippets.map((txt, idx) => (
                          <div key={idx} className="rounded-xl border border-white/[0.06] bg-[#08080B] p-3 text-[12px] text-[#C4C4CE]">
                            <span className="mr-2 font-mono text-[11px] text-[#A78BFA]">#{idx + 1}</span>
                            {txt}
                          </div>
                        ))}
                      </>
                    ) : (
                      <EmptyState label="Select a presentation to inspect slides" />
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* TASKS */}
          {tab === 'tasks' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {taskLists.length > 0 && (
                  <select
                    value={selectedTaskListId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedTaskListId(nextId);
                      void listTasks(token, nextId).then(setTasks).catch(handleApiError);
                    }}
                    className="rounded-xl border border-white/[0.1] bg-[#0B0B0F] px-3 py-2 text-[12.5px] text-[#F2F2F5]"
                  >
                    {taskLists.map((tl) => (
                      <option key={tl.id} value={tl.id}>
                        {tl.title}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  type="text"
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="New task…"
                  className="flex-1 min-w-[200px] rounded-xl border border-white/[0.08] bg-[#0B0B0F] px-3 py-2 text-[12.5px] text-[#F2F2F5] outline-none"
                />
                <button
                  type="button"
                  disabled={!newTaskTitle.trim() || !selectedTaskListId}
                  onClick={() => {
                    const title = newTaskTitle.trim();
                    setConfirmRequest({
                      title: 'Add task to Google Tasks?',
                      description: `Create task "${title}" in the selected task list?`,
                      confirmLabel: 'Add task',
                      onConfirm: async () => {
                        await createTask(token, selectedTaskListId, title);
                        setNewTaskTitle('');
                        setTasks(await listTasks(token, selectedTaskListId));
                        setNotice(`Added task "${title}".`);
                      },
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#F2F2F5] px-3.5 py-2 text-[12px] font-medium text-[#050507] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Task
                </button>
              </div>
              {loading ? (
                <SkeletonRows />
              ) : tasks.length === 0 ? (
                <EmptyState label="No tasks in this list" />
              ) : (
                <div className="space-y-2">
                  {tasks.map((t) => {
                    const done = t.status === 'completed';
                    return (
                      <div key={t.id} className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0B0B0F] px-4 py-3">
                        <button
                          type="button"
                          onClick={() => {
                            const nextStatus = done ? 'needsAction' : 'completed';
                            setConfirmRequest({
                              title: done ? 'Reopen task?' : 'Mark task complete?',
                              description: `Update "${t.title}" to ${done ? 'incomplete' : 'completed'}?`,
                              confirmLabel: 'Update',
                              onConfirm: async () => {
                                await toggleTaskStatus(token, selectedTaskListId, t.id, nextStatus);
                                setTasks(await listTasks(token, selectedTaskListId));
                              },
                            });
                          }}
                          className="flex min-w-0 items-center gap-3 text-left"
                        >
                          <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${done ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-300' : 'border-white/[0.2]'}`}>
                            {done && <Check className="h-3 w-3" />}
                          </span>
                          <span className={`truncate text-[13px] ${done ? 'text-[#6E6E7A] line-through' : 'text-[#F2F2F5]'}`}>
                            {t.title}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmRequest({
                              title: 'Delete task?',
                              description: `Permanently delete "${t.title}" from Google Tasks?`,
                              confirmLabel: 'Delete',
                              destructive: true,
                              onConfirm: async () => {
                                await deleteTask(token, selectedTaskListId, t.id);
                                setTasks(await listTasks(token, selectedTaskListId));
                                setNotice(`Deleted task "${t.title}".`);
                              },
                            });
                          }}
                          aria-label={`Delete ${t.title}`}
                          className="rounded-lg border border-red-500/20 p-1.5 text-red-300 hover:bg-red-950/30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* CHAT */}
          {tab === 'chat' && (
            <section className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.08] bg-[#0B0B0F] px-4 py-3 text-[12px] text-[#A1A1AA]">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#A78BFA]" />
                <span>
                  Google Chat requires a Business or Enterprise Google Workspace account and a one-time Chat app setup in{' '}
                  <a href={CHAT_APP_CONFIG_URL} target="_blank" rel="noreferrer" className="text-[#EDE9FE] underline">
                    Google Cloud Console ({WORKSPACE_PROJECT_ID})
                  </a>
                  .
                </span>
              </div>
              {loading ? (
                <SkeletonRows />
              ) : chatSpaces.length === 0 ? (
                <EmptyState label="No Chat spaces available" detail="Consumer @gmail.com accounts cannot access Google Chat spaces." />
              ) : (
                <div className="grid gap-4 md:grid-cols-[1fr_1.4fr]">
                  <div className="space-y-2">
                    {chatSpaces.map((sp) => (
                      <button
                        key={sp.name}
                        type="button"
                        onClick={() => {
                          setSelectedSpace(sp);
                          void listChatMessages(token, sp.name).then(setChatMessages).catch(handleApiError);
                        }}
                        className={`flex w-full flex-col rounded-xl border px-3.5 py-2.5 text-left ${
                          selectedSpace?.name === sp.name
                            ? 'border-[#7C3AED]/50 bg-[#141422]'
                            : 'border-white/[0.06] bg-[#0B0B0F]'
                        }`}
                      >
                        <span className="truncate text-[13px] font-medium text-[#F2F2F5]">
                          {sp.displayName || sp.name}
                        </span>
                        <span className="text-[11px] text-[#6E6E7A]">{sp.spaceType || 'SPACE'}</span>
                      </button>
                    ))}
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-3">
                    {selectedSpace ? (
                      <>
                        <div className="text-[14px] font-medium text-[#F2F2F5]">
                          {selectedSpace.displayName || selectedSpace.name}
                        </div>
                        <div className="max-h-60 space-y-2 overflow-y-auto">
                          {chatMessages.length === 0 ? (
                            <EmptyState label="No messages in this space" />
                          ) : (
                            chatMessages.map((m) => (
                              <div key={m.name} className="rounded-xl border border-white/[0.05] bg-[#08080B] px-3 py-2 text-[12px]">
                                <div className="text-[11px] text-[#A78BFA]">{m.sender?.displayName || 'Member'}</div>
                                <div className="mt-0.5 text-[#D4D4DC]">{m.text || '(No text)'}</div>
                              </div>
                            ))
                          )}
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={newChatText}
                            onChange={(e) => setNewChatText(e.target.value)}
                            placeholder="Send a message…"
                            className="flex-1 rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none"
                          />
                          <button
                            type="button"
                            disabled={!newChatText.trim()}
                            onClick={() => {
                              const txt = newChatText.trim();
                              setConfirmRequest({
                                title: 'Send Google Chat message?',
                                description: `Post this message to "${selectedSpace.displayName || selectedSpace.name}"?`,
                                details: [txt],
                                confirmLabel: 'Send',
                                onConfirm: async () => {
                                  await sendChatMessage(token, selectedSpace.name, txt);
                                  setNewChatText('');
                                  setChatMessages(await listChatMessages(token, selectedSpace.name));
                                },
                              });
                            }}
                            className="rounded-lg bg-[#F2F2F5] px-3.5 py-1.5 text-[12px] font-medium text-[#050507] disabled:opacity-40"
                          >
                            Send
                          </button>
                        </div>
                      </>
                    ) : (
                      <EmptyState label="Select a Chat space" />
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* FORMS */}
          {tab === 'forms' && (
            <section className="space-y-4">
              <div className="flex flex-wrap gap-2 rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-3">
                <input
                  type="text"
                  value={newFormTitle}
                  onChange={(e) => setNewFormTitle(e.target.value)}
                  placeholder="New Google Form title…"
                  className="flex-1 min-w-[200px] rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none"
                />
                <button
                  type="button"
                  disabled={!newFormTitle.trim()}
                  onClick={() => {
                    const title = newFormTitle.trim();
                    setConfirmRequest({
                      title: 'Create Google Form?',
                      description: `Create a new form titled "${title}"?`,
                      confirmLabel: 'Create Form',
                      onConfirm: async () => {
                        await createGoogleForm(token, title);
                        setNewFormTitle('');
                        setNotice(`Created form "${title}".`);
                        await loadActiveTab('forms', token);
                      },
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3.5 py-1.5 text-[12px] font-medium text-[#050507] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create Form
                </button>
              </div>
              {loading ? (
                <SkeletonRows />
              ) : formsList.length === 0 ? (
                <EmptyState label="No Google Forms found" />
              ) : (
                <div className="grid gap-4 md:grid-cols-[1fr_1.3fr]">
                  <div className="space-y-2">
                    {formsList.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => {
                          void (async () => {
                            const [detail, count] = await Promise.all([
                              getGoogleForm(token, f.id),
                              listFormResponsesCount(token, f.id).catch(() => null),
                            ]);
                            setSelectedForm(detail);
                            setFormResponsesCount(count);
                          })().catch(handleApiError);
                        }}
                        className={`flex w-full flex-col rounded-xl border px-3.5 py-2.5 text-left ${
                          selectedForm?.formId === f.id
                            ? 'border-[#7C3AED]/50 bg-[#141422]'
                            : 'border-white/[0.06] bg-[#0B0B0F]'
                        }`}
                      >
                        <span className="truncate text-[13px] font-medium text-[#F2F2F5]">{f.name}</span>
                        <span className="text-[11px] text-[#6E6E7A]">{formatDate(f.modifiedTime)}</span>
                      </button>
                    ))}
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-2.5">
                    {selectedForm ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[14px] font-medium text-[#F2F2F5]">{selectedForm.title}</span>
                          {selectedForm.responderUri && (
                            <a href={selectedForm.responderUri} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11.5px] text-[#A78BFA] hover:underline">
                              Open <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                        <div className="text-[12px] text-[#8B8B96]">
                          {selectedForm.questionCount} item(s)
                          {formResponsesCount !== null ? ` · ${formResponsesCount} response(s)` : ''}
                        </div>
                        {selectedForm.questions.map((q, i) => (
                          <div key={i} className="rounded-lg border border-white/[0.05] bg-[#08080B] px-3 py-2 text-[12px] text-[#C4C4CE]">
                            {i + 1}. {q}
                          </div>
                        ))}
                      </>
                    ) : (
                      <EmptyState label="Select a form to inspect items and responses" />
                    )}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* KEEP (Enterprise-only honest prerequisite card) */}
          {tab === 'keep' && (
            <section className="rounded-2xl border border-amber-500/25 bg-[#0B0B0F] p-6 space-y-3">
              <div className="flex items-center gap-2.5 text-amber-300">
                <StickyNote className="h-5 w-5" />
                <h2 className="text-[15px] font-medium">Google Keep requires an Enterprise Workspace admin setup</h2>
              </div>
              <p className="text-[13px] leading-relaxed text-[#A1A1AA]">
                The Google Keep API (<code className="font-mono text-[12px] text-[#EDE9FE]">keep.googleapis.com</code>) is restricted to enterprise Google Workspace administrators using service accounts with domain-wide delegation. Consumer <code className="font-mono text-[12px] text-[#EDE9FE]">@gmail.com</code> accounts cannot authorize Keep via browser sign-in, and Google rejected the Keep scope on this app&apos;s user consent screen.
              </p>
              <p className="text-[12px] text-[#7A7A86]">
                Use <strong>Tasks</strong> or <strong>Docs</strong> inside JARVIS Workspace for notes and checklists that work directly with your signed-in Google account.
              </p>
            </section>
          )}

          {/* MEET */}
          {tab === 'meet' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-4">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmRequest({
                      title: 'Create Google Meet space?',
                      description: 'Create a new Google Meet room linked to your Google account?',
                      confirmLabel: 'Create meeting',
                      onConfirm: async () => {
                        const created = await createMeetSpace(token);
                        setMeetSpaces((prev) => [created, ...prev]);
                        setNotice(`Created Google Meet room ${created.meetingCode ?? ''}.`.trim());
                      },
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#F2F2F5] px-4 py-2 text-[12px] font-medium text-[#050507] hover:bg-white"
                >
                  <Video className="h-3.5 w-3.5" />
                  Create Meet Space
                </button>
                <input
                  type="text"
                  value={lookupMeetCode}
                  onChange={(e) => setLookupMeetCode(e.target.value)}
                  placeholder="Lookup space ID or meeting code…"
                  className="flex-1 min-w-[200px] rounded-xl border border-white/[0.08] bg-[#14141B] px-3 py-2 text-[12.5px] text-[#F2F2F5] outline-none"
                />
                <button
                  type="button"
                  disabled={!lookupMeetCode.trim()}
                  onClick={() => {
                    void getMeetSpace(token, lookupMeetCode)
                      .then((sp) => {
                        setMeetSpaces((prev) => [sp, ...prev.filter((x) => x.name !== sp.name)]);
                        setLookupMeetCode('');
                      })
                      .catch(handleApiError);
                  }}
                  className="rounded-xl border border-white/[0.1] bg-[#14141B] px-3.5 py-2 text-[12px] text-[#E4E4EA] disabled:opacity-40"
                >
                  Lookup
                </button>
              </div>
              {meetSpaces.length === 0 ? (
                <EmptyState label="No Meet spaces created this session" detail="Create a new meeting room or look up an existing space code." />
              ) : (
                <div className="space-y-2">
                  {meetSpaces.map((sp) => (
                    <div key={sp.name} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#0B0B0F] px-4 py-3">
                      <div>
                        <div className="text-[13px] font-medium text-[#F2F2F5]">{sp.meetingCode || sp.name}</div>
                        {sp.meetingUri && <div className="text-[11.5px] text-[#8B8B96]">{sp.meetingUri}</div>}
                      </div>
                      {sp.meetingUri && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(sp.meetingUri!).then(() => {
                                setCopiedUri(sp.meetingUri!);
                                setTimeout(() => setCopiedUri(null), 1500);
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] px-2.5 py-1 text-[11.5px] text-[#C4C4CE]"
                          >
                            {copiedUri === sp.meetingUri ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
                            Copy
                          </button>
                          <a href={sp.meetingUri} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg bg-[#7C3AED]/20 px-3 py-1 text-[11.5px] font-medium text-[#EDE9FE]">
                            Join <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* CONTACTS */}
          {tab === 'contacts' && (
            <section className="space-y-4">
              <div className="grid gap-2 rounded-2xl border border-white/[0.06] bg-[#0B0B0F] p-3 sm:grid-cols-5">
                <input type="text" value={contactGiven} onChange={(e) => setContactGiven(e.target.value)} placeholder="First name" className="rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none" />
                <input type="text" value={contactFamily} onChange={(e) => setContactFamily(e.target.value)} placeholder="Last name" className="rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none" />
                <input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="Email" className="rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none" />
                <input type="tel" value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="Phone" className="rounded-lg border border-white/[0.08] bg-[#14141B] px-3 py-1.5 text-[12.5px] text-[#F2F2F5] outline-none" />
                <button
                  type="button"
                  disabled={!contactGiven.trim()}
                  onClick={() => {
                    const givenName = contactGiven.trim();
                    setConfirmRequest({
                      title: 'Add Google Contact?',
                      description: `Save "${givenName} ${contactFamily.trim()}" to your Google Contacts?`,
                      details: [contactEmail.trim(), contactPhone.trim()].filter(Boolean),
                      confirmLabel: 'Save Contact',
                      onConfirm: async () => {
                        await createContact(token, {
                          givenName,
                          familyName: contactFamily,
                          email: contactEmail,
                          phone: contactPhone,
                        });
                        setContactGiven('');
                        setContactFamily('');
                        setContactEmail('');
                        setContactPhone('');
                        setNotice(`Saved contact "${givenName}".`);
                        await loadActiveTab('contacts', token);
                      },
                    });
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3 py-1.5 text-[12px] font-medium text-[#050507] disabled:opacity-40"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Add
                </button>
              </div>
              {loading ? (
                <SkeletonRows />
              ) : contacts.length === 0 ? (
                <EmptyState label="No contacts returned" />
              ) : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {contacts.map((c) => (
                    <div key={c.resourceName} className="rounded-xl border border-white/[0.06] bg-[#0B0B0F] px-4 py-3">
                      <div className="text-[13px] font-medium text-[#F2F2F5]">{c.name}</div>
                      {c.email && <div className="text-[11.5px] text-[#A1A1AA]">{c.email}</div>}
                      {c.phone && <div className="text-[11.5px] text-[#6E6E7A]">{c.phone}</div>}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* CLASSROOM */}
          {tab === 'classroom' && (
            <section className="space-y-4">
              {loading ? (
                <SkeletonRows />
              ) : courses.length === 0 ? (
                <EmptyState label="No Google Classroom courses found" />
              ) : (
                <div className="grid gap-4 md:grid-cols-[1fr_1.4fr]">
                  <div className="space-y-2">
                    {courses.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setSelectedCourse(c);
                          void listClassroomDetails(token, c.id)
                            .then((res) => {
                              setCourseWork(res.courseWork);
                              setAnnouncements(res.announcements);
                            })
                            .catch(handleApiError);
                        }}
                        className={`flex w-full flex-col rounded-xl border px-3.5 py-2.5 text-left ${
                          selectedCourse?.id === c.id
                            ? 'border-[#7C3AED]/50 bg-[#141422]'
                            : 'border-white/[0.06] bg-[#0B0B0F]'
                        }`}
                      >
                        <span className="truncate text-[13px] font-medium text-[#F2F2F5]">{c.name}</span>
                        {c.section && <span className="text-[11px] text-[#6E6E7A]">{c.section}</span>}
                      </button>
                    ))}
                  </div>
                  <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-4">
                    {selectedCourse ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[14px] font-medium text-[#F2F2F5]">{selectedCourse.name}</span>
                          {selectedCourse.alternateLink && (
                            <a href={selectedCourse.alternateLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11.5px] text-[#A78BFA] hover:underline">
                              Open <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                        <div className="space-y-2">
                          <div className="text-[11.5px] font-medium uppercase tracking-wider text-[#8B8B96]">Coursework</div>
                          {courseWork.length === 0 ? (
                            <p className="text-[12px] text-[#6E6E7A]">No coursework returned.</p>
                          ) : (
                            courseWork.map((w) => (
                              <div key={w.id} className="rounded-lg border border-white/[0.05] bg-[#08080B] px-3 py-2 text-[12px] text-[#C4C4CE]">
                                {w.title}
                              </div>
                            ))
                          )}
                        </div>
                        <div className="space-y-2">
                          <div className="text-[11.5px] font-medium uppercase tracking-wider text-[#8B8B96]">Announcements</div>
                          {announcements.length === 0 ? (
                            <p className="text-[12px] text-[#6E6E7A]">No announcements returned.</p>
                          ) : (
                            announcements.map((a) => (
                              <div key={a.id} className="rounded-lg border border-white/[0.05] bg-[#08080B] px-3 py-2 text-[12px] text-[#C4C4CE]">
                                {a.text}
                              </div>
                            ))
                          )}
                        </div>
                      </>
                    ) : (
                      <EmptyState label="Select a course to view coursework and announcements" />
                    )}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      <WorkspaceConfirmModal
        request={confirmRequest}
        busy={confirmBusy}
        onCancel={() => setConfirmRequest(null)}
        onConfirm={() => void executeConfirmedAction()}
      />
    </div>
  );
};
