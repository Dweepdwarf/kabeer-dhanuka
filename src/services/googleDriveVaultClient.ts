import type { EncryptedVaultBundle } from './encryptedVault.ts';

const VAULT_FILE_NAME = 'jarvis-vault.enc.json';
const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';

async function findVaultFileId(accessToken: string): Promise<string | null> {
  const q = encodeURIComponent(`name='${VAULT_FILE_NAME}' and trashed=false`);
  const res = await fetch(
    `${DRIVE_FILES_URL}?spaces=appDataFolder&fields=files(id,name,modifiedTime)&q=${q}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    },
  );
  if (!res.ok) {
    throw new Error(`Drive appDataFolder lookup failed (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as { files?: Array<{ id?: string }> };
  return data.files?.[0]?.id ?? null;
}

export async function testDriveAppDataConnection(accessToken: string): Promise<{
  ok: boolean;
  message: string;
  hasRemoteVault: boolean;
}> {
  if (!accessToken.trim()) {
    return { ok: false, message: 'Sign in with Google first to grant Drive appDataFolder access.', hasRemoteVault: false };
  }
  try {
    const fileId = await findVaultFileId(accessToken.trim());
    return {
      ok: true,
      hasRemoteVault: Boolean(fileId),
      message: fileId
        ? 'Drive appDataFolder connected. Encrypted vault backup found.'
        : 'Drive appDataFolder connected. Ready to store encrypted vault.',
    };
  } catch (err) {
    return {
      ok: false,
      hasRemoteVault: false,
      message: err instanceof Error ? err.message : 'Unable to reach Google Drive appDataFolder.',
    };
  }
}

export async function uploadEncryptedVaultToDrive(
  accessToken: string,
  bundle: EncryptedVaultBundle,
): Promise<{ fileId: string; updatedAt: string }> {
  if (!accessToken.trim()) {
    throw new Error('Google access token missing. Sign in again to sync vault.');
  }
  const token = accessToken.trim();
  const existingId = await findVaultFileId(token);
  const metadata = {
    name: VAULT_FILE_NAME,
    ...(existingId ? {} : { parents: ['appDataFolder'] }),
  };

  const boundary = `jarvis_vault_${Math.random().toString(36).slice(2, 12)}`;
  const body = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json',
    '',
    JSON.stringify(bundle),
    `--${boundary}--`,
  ].join('\r\n');

  const url = existingId
    ? `${DRIVE_UPLOAD_URL}/${encodeURIComponent(existingId)}?uploadType=multipart&fields=id,modifiedTime`
    : `${DRIVE_UPLOAD_URL}?uploadType=multipart&fields=id,modifiedTime`;

  const res = await fetch(url, {
    method: existingId ? 'PATCH' : 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!res.ok) {
    throw new Error(`Drive vault upload failed (HTTP ${res.status}).`);
  }
  const saved = (await res.json()) as { id: string; modifiedTime?: string };
  return {
    fileId: saved.id,
    updatedAt: saved.modifiedTime ?? new Date().toISOString(),
  };
}

export async function downloadEncryptedVaultFromDrive(
  accessToken: string,
): Promise<EncryptedVaultBundle | null> {
  if (!accessToken.trim()) {
    throw new Error('Google access token missing. Sign in again to restore vault.');
  }
  const token = accessToken.trim();
  const fileId = await findVaultFileId(token);
  if (!fileId) return null;

  const res = await fetch(`${DRIVE_FILES_URL}/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error(`Drive vault download failed (HTTP ${res.status}).`);
  }
  const bundle = (await res.json()) as EncryptedVaultBundle;
  if (!bundle || bundle.format !== 'jarvis-vault-v1') {
    throw new Error('Downloaded Drive file is not a valid JARVIS encrypted vault.');
  }
  return bundle;
}
