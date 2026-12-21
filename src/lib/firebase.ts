import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const WORKSPACE_PROJECT_ID: string = firebaseConfig.projectId;

export type GoogleServiceScopeKey =
  | 'vault'
  | 'gmail_read'
  | 'gmail_compose'
  | 'gmail_modify'
  | 'gmail_send'
  | 'calendar_read'
  | 'calendar_write'
  | 'drive_read'
  | 'drive_write'
  | 'docs'
  | 'sheets'
  | 'slides'
  | 'contacts'
  | 'tasks'
  | 'youtube'
  | 'youtube_analytics'
  | 'meet_read'
  | 'bigquery_read';

export interface GoogleScopeDefinition {
  key: GoogleServiceScopeKey;
  label: string;
  service: string;
  scope: string;
  accessLevel: 'read' | 'write';
  reason: string;
}

export const GOOGLE_SCOPE_CATALOG: readonly GoogleScopeDefinition[] = [
  {
    key: 'vault',
    label: 'Encrypted Vault Backup',
    service: 'Drive (AppData)',
    scope: 'https://www.googleapis.com/auth/drive.appdata',
    accessLevel: 'write',
    reason: 'Phase 1 encrypted backup & restore inside private app data folder.',
  },
  {
    key: 'gmail_read',
    label: 'Gmail — Read & Search',
    service: 'Gmail',
    scope: 'https://www.googleapis.com/auth/gmail.readonly',
    accessLevel: 'read',
    reason: 'Search, read, summarize unread threads, daily inbox digest, and attachment metadata.',
  },
  {
    key: 'gmail_compose',
    label: 'Gmail — Drafts',
    service: 'Gmail',
    scope: 'https://www.googleapis.com/auth/gmail.compose',
    accessLevel: 'write',
    reason: 'Save drafted replies in your Gmail Drafts folder without sending.',
  },
  {
    key: 'gmail_modify',
    label: 'Gmail — Labels & Archive',
    service: 'Gmail',
    scope: 'https://www.googleapis.com/auth/gmail.modify',
    accessLevel: 'write',
    reason: 'Archive messages, apply labels, and mark threads read after confirmation.',
  },
  {
    key: 'gmail_send',
    label: 'Gmail — Send (ASK Confirm)',
    service: 'Gmail',
    scope: 'https://www.googleapis.com/auth/gmail.send',
    accessLevel: 'write',
    reason: 'Send an email ONLY after you review the full draft and confirm.',
  },
  {
    key: 'calendar_read',
    label: 'Calendar — View & Conflicts',
    service: 'Calendar',
    scope: 'https://www.googleapis.com/auth/calendar.readonly',
    accessLevel: 'read',
    reason: 'View events, detect scheduling conflicts, find free time, and prepare meeting briefs.',
  },
  {
    key: 'calendar_write',
    label: 'Calendar — Create & Reschedule',
    service: 'Calendar',
    scope: 'https://www.googleapis.com/auth/calendar.events',
    accessLevel: 'write',
    reason: 'Create and reschedule calendar events after spoken conflict check and confirmation.',
  },
  {
    key: 'drive_read',
    label: 'Drive — Search & Read',
    service: 'Drive',
    scope: 'https://www.googleapis.com/auth/drive.readonly',
    accessLevel: 'read',
    reason: 'Search files, read documents, summarize content, and answer questions on a file.',
  },
  {
    key: 'drive_write',
    label: 'Drive — Save App Files',
    service: 'Drive',
    scope: 'https://www.googleapis.com/auth/drive.file',
    accessLevel: 'write',
    reason: 'Create folders/files and save email attachments (e.g. invoices) to Drive.',
  },
  {
    key: 'docs',
    label: 'Google Docs',
    service: 'Docs',
    scope: 'https://www.googleapis.com/auth/documents',
    accessLevel: 'write',
    reason: 'Read, create, and edit Google Docs.',
  },
  {
    key: 'sheets',
    label: 'Google Sheets',
    service: 'Sheets',
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    accessLevel: 'write',
    reason: 'Read, create, and edit Google Sheets.',
  },
  {
    key: 'slides',
    label: 'Google Slides',
    service: 'Slides',
    scope: 'https://www.googleapis.com/auth/presentations',
    accessLevel: 'write',
    reason: 'Read, create, and edit Google Slides.',
  },
  {
    key: 'contacts',
    label: 'Google Contacts',
    service: 'Contacts',
    scope: 'https://www.googleapis.com/auth/contacts.readonly',
    accessLevel: 'read',
    reason: 'Resolve contact names like "text Rahul" to email or phone number.',
  },
  {
    key: 'tasks',
    label: 'Google Tasks',
    service: 'Tasks',
    scope: 'https://www.googleapis.com/auth/tasks',
    accessLevel: 'write',
    reason: 'Sync Google Tasks with your assistant task list.',
  },
  {
    key: 'youtube',
    label: 'YouTube (Read-Only)',
    service: 'YouTube',
    scope: 'https://www.googleapis.com/auth/youtube.readonly',
    accessLevel: 'read',
    reason: 'Search videos and read available details/caption metadata.',
  },
  {
    key: 'youtube_analytics',
    label: 'YouTube Analytics (Read-Only)',
    service: 'YouTube Analytics',
    scope: 'https://www.googleapis.com/auth/yt-analytics.readonly',
    accessLevel: 'read',
    reason: 'Read channel and video performance reports for channels you own.',
  },
  {
    key: 'meet_read',
    label: 'Google Meet (Read-Only)',
    service: 'Google Meet',
    scope: 'https://www.googleapis.com/auth/meetings.space.readonly',
    accessLevel: 'read',
    reason: 'List and inspect Meet spaces and supported meeting metadata.',
  },
  {
    key: 'bigquery_read',
    label: 'BigQuery (Read-Only)',
    service: 'BigQuery',
    scope: 'https://www.googleapis.com/auth/bigquery.readonly',
    accessLevel: 'read',
    reason: 'Run read-only queries and inspect BigQuery datasets you can access.',
  },
] as const;

export const UNAVAILABLE_GOOGLE_APIS = [
  {
    service: 'Google Keep',
    reason:
      'Official Google Keep API is restricted to enterprise Google Workspace domains and is unavailable to personal consumer accounts. No scraping is performed.',
  },
  {
    service: 'Google Photos',
    reason:
      'Google Photos Library API deprecated broad read scopes for third-party apps in March 2025. Direct library scanning is skipped; no scraping is performed.',
  },
] as const;

// Phase 1 default login provider requests ONLY basic identity + private vault backup.
// Phase 5 Workspace scopes are requested INCREMENTALLY on first use!
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.addScope('openid');
googleAuthProvider.addScope('email');
googleAuthProvider.addScope('profile');
googleAuthProvider.addScope('https://www.googleapis.com/auth/drive.appdata');

// Strictly in-memory OAuth access token cache — NEVER persisted to localStorage/sessionStorage.
let cachedGoogleAccessToken: string | null = null;
let cachedTokenExpiresAt = 0;
const grantedScopeSet = new Set<string>();
const grantedServiceKeys = new Set<GoogleServiceScopeKey>();

export interface GoogleAuthSnapshot {
  signedIn: boolean;
  email: string | null;
  displayName: string | null;
  hasActiveToken: boolean;
  expiresAtMs: number;
  grantedServiceKeys: GoogleServiceScopeKey[];
  grantedScopes: string[];
}

export const getCachedGoogleAccessToken = (): string | null => {
  if (!cachedGoogleAccessToken) return null;
  if (cachedTokenExpiresAt && Date.now() >= cachedTokenExpiresAt) {
    cachedGoogleAccessToken = null;
    cachedTokenExpiresAt = 0;
    return null;
  }
  return cachedGoogleAccessToken;
};

export const clearWorkspaceAccessToken = (): void => {
  cachedGoogleAccessToken = null;
  cachedTokenExpiresAt = 0;
};

export const hasGoogleScope = (serviceKey: GoogleServiceScopeKey): boolean =>
  Boolean(getCachedGoogleAccessToken() && grantedServiceKeys.has(serviceKey));

export const getGoogleAuthSnapshot = (): GoogleAuthSnapshot => {
  const user: User | null = auth.currentUser;
  const activeToken = getCachedGoogleAccessToken();
  return {
    signedIn: Boolean(user),
    email: user?.email ?? null,
    displayName: user?.displayName ?? null,
    hasActiveToken: Boolean(activeToken),
    expiresAtMs: activeToken ? cachedTokenExpiresAt : 0,
    grantedServiceKeys: activeToken ? Array.from(grantedServiceKeys) : [],
    grantedScopes: activeToken ? Array.from(grantedScopeSet) : [],
  };
};

let isSigningIn = false;

export const formatFirebaseAuthError = (err: unknown): string => {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  const hostname =
    typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : 'this app domain';

  switch (code) {
    case 'auth/unauthorized-domain':
      return `Google Sign-In is blocked because "${hostname}" is not in Firebase Authorized domains (project ${WORKSPACE_PROJECT_ID}). Add "${hostname}" in Firebase Console → Authentication → Settings → Authorized domains, then try again.`;
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by the browser. Allow pop-ups for this site and try again.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in popup was closed before completing sign-in.';
    case 'auth/cancelled-popup-request':
      return 'A sign-in popup is already open or was superseded. Please try again.';
    case 'auth/operation-not-allowed':
      return `Google Sign-In is not enabled in Firebase Authentication for project ${WORKSPACE_PROJECT_ID}.`;
    case 'auth/network-request-failed':
      return 'Network error while contacting Google Sign-In. Check your connection and try again.';
    case 'auth/invalid-api-key':
      return `Firebase API key in firebase-applet-config.json is invalid for project ${WORKSPACE_PROJECT_ID}.`;
    case 'auth/internal-error':
      return 'Google Sign-In encountered an internal browser or iframe error. Try opening the app in a new browser tab or checking pop-up permissions.';
    default:
      if (err instanceof Error && err.message.trim()) {
        return err.message;
      }
      return 'Google sign-in failed. Please allow pop-ups and try again.';
  }
};

export const getWorkspaceAccessToken = (): string | null => getCachedGoogleAccessToken();

export const initWorkspaceAuth = (
  onAuthSuccess?: (user: User, accessToken: string) => void,
  onAuthFailure?: () => void,
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      const token = getCachedGoogleAccessToken();
      if (token) {
        onAuthSuccess?.(user, token);
      } else if (!isSigningIn) {
        clearWorkspaceAccessToken();
        onAuthFailure?.();
      }
    } else {
      clearWorkspaceAccessToken();
      grantedScopeSet.clear();
      grantedServiceKeys.clear();
      onAuthFailure?.();
    }
  });
};

export const signInWithGoogle = async () => {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, googleAuthProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      cachedGoogleAccessToken = credential.accessToken;
      cachedTokenExpiresAt = Date.now() + 55 * 60 * 1000;
      grantedScopeSet.add('openid');
      grantedScopeSet.add('email');
      grantedScopeSet.add('profile');
      grantedScopeSet.add('https://www.googleapis.com/auth/drive.appdata');
      grantedServiceKeys.add('vault');
    }
    return result;
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  } finally {
    isSigningIn = false;
  }
};

export const googleWorkspaceSignIn = async (): Promise<{ user: User; accessToken: string }> => {
  isSigningIn = true;
  try {
    const provider = new GoogleAuthProvider();
    provider.addScope('openid');
    provider.addScope('email');
    provider.addScope('profile');
    for (const s of grantedScopeSet) {
      provider.addScope(s);
    }
    provider.addScope('https://www.googleapis.com/auth/drive.appdata');
    provider.setCustomParameters({
      include_granted_scopes: 'true',
    });
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google did not return an access token. Please try signing in again.');
    }
    cachedGoogleAccessToken = credential.accessToken;
    cachedTokenExpiresAt = Date.now() + 55 * 60 * 1000;
    grantedScopeSet.add('openid');
    grantedScopeSet.add('email');
    grantedScopeSet.add('profile');
    grantedScopeSet.add('https://www.googleapis.com/auth/drive.appdata');
    grantedServiceKeys.add('vault');
    return { user: result.user, accessToken: credential.accessToken };
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  } finally {
    isSigningIn = false;
  }
};

/**
 * Incremental scope consent: requests ONLY the requested service's Google scope(s)
 * plus any scopes already granted in this session so permissions stay additive and minimal.
 */
export const requestIncrementalGoogleScope = async (
  serviceKeys: GoogleServiceScopeKey | GoogleServiceScopeKey[],
): Promise<{ accessToken: string; grantedServiceKeys: GoogleServiceScopeKey[] }> => {
  const keys = Array.isArray(serviceKeys) ? serviceKeys : [serviceKeys];
  const provider = new GoogleAuthProvider();
  provider.addScope('openid');
  provider.addScope('email');
  provider.addScope('profile');

  // Preserve already-granted scopes in this memory session
  for (const s of grantedScopeSet) {
    provider.addScope(s);
  }

  // Add only the newly requested service scopes
  const addedScopes: string[] = [];
  for (const key of keys) {
    const def = GOOGLE_SCOPE_CATALOG.find((item) => item.key === key);
    if (def) {
      provider.addScope(def.scope);
      addedScopes.push(def.scope);
    }
  }

  provider.setCustomParameters({
    include_granted_scopes: 'true',
    prompt: 'consent',
  });

  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google did not return an access token for the requested permissions.');
    }

    cachedGoogleAccessToken = credential.accessToken;
    cachedTokenExpiresAt = Date.now() + 55 * 60 * 1000;
    grantedScopeSet.add('openid');
    grantedScopeSet.add('email');
    grantedScopeSet.add('profile');
    for (const s of addedScopes) grantedScopeSet.add(s);
    for (const k of keys) grantedServiceKeys.add(k);

    return {
      accessToken: credential.accessToken,
      grantedServiceKeys: Array.from(grantedServiceKeys),
    };
  } catch (err) {
    throw new Error(formatFirebaseAuthError(err));
  } finally {
    isSigningIn = false;
  }
};

/**
 * Revokes a single service permission locally (and revokes the Google OAuth token when
 * revoking all or requesting a fresh least-privilege token on next use).
 */
export const revokeGoogleService = async (
  serviceKey: GoogleServiceScopeKey | 'all',
): Promise<{ ok: boolean; revokedRemoteToken: boolean }> => {
  const tokenToRevoke = cachedGoogleAccessToken;
  let revokedRemoteToken = false;

  if (serviceKey === 'all') {
    if (tokenToRevoke) {
      try {
        const res = await fetch(
          `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tokenToRevoke)}`,
          { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
        );
        revokedRemoteToken = res.ok;
      } catch {
        revokedRemoteToken = false;
      }
    }
    clearWorkspaceAccessToken();
    grantedScopeSet.clear();
    grantedServiceKeys.clear();
    return { ok: true, revokedRemoteToken };
  }

  const def = GOOGLE_SCOPE_CATALOG.find((item) => item.key === serviceKey);
  if (def) {
    grantedScopeSet.delete(def.scope);
  }
  grantedServiceKeys.delete(serviceKey);

  // Google OAuth2 revokes at the token level rather than single-scope PATCH.
  // Clear the active token so the next access MUST re-consent without the revoked scope.
  if (tokenToRevoke) {
    try {
      const res = await fetch(
        `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tokenToRevoke)}`,
        { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
      );
      revokedRemoteToken = res.ok;
    } catch {
      revokedRemoteToken = false;
    }
  }
  clearWorkspaceAccessToken();
  return { ok: true, revokedRemoteToken };
};

export const logOut = async () => {
  clearWorkspaceAccessToken();
  grantedScopeSet.clear();
  grantedServiceKeys.clear();
  await signOut(auth);
};

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  const headers = new Headers(init.headers);
  if (user) {
    try {
      const token = await user.getIdToken();
      headers.set('Authorization', `Bearer ${token}`);
    } catch {
      // Proceed with local-first request if token refresh fails
    }
  }
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}

export async function optionalAuthHeaders(): Promise<Record<string, string>> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return {};
  try {
    const token = await user.getIdToken();
    return { Authorization: `Bearer ${token}` };
  } catch {
    return {};
  }
}
