import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

/**
 * Local-only, consent-gated workspace vault for future authorized custom voice
 * adaptation. Never uploads audio externally, never clones any voice without
 * explicit rights confirmation, and never claims a model is trained until real
 * local GPU training has run and passed validation.
 */

export interface CustomVoiceRecordingMeta {
  id: string;
  label: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  consentStatement: string;
  rightsConfirmed: true;
  createdAtIso: string;
  sha256: string;
}

export interface CustomVoiceStatus {
  storageDir: string;
  localOnly: true;
  trainingStatus: 'not_trained';
  trainingNote: string;
  fallbackVoiceId: string;
  recordings: CustomVoiceRecordingMeta[];
  totalSizeBytes: number;
  requirements: string[];
}

const MAX_RECORDING_BYTES = 15 * 1024 * 1024; // 15 MB per sample
const ALLOWED_MIME_TYPES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/mpeg',
  'audio/mp3',
  'audio/webm',
  'audio/ogg',
  'audio/flac',
]);

function getVaultDir(): string {
  return path.resolve(process.cwd(), '.data', 'custom-voice');
}

function getManifestPath(): string {
  return path.join(getVaultDir(), 'manifest.json');
}

async function readManifest(): Promise<CustomVoiceRecordingMeta[]> {
  try {
    const raw = await fsp.readFile(getManifestPath(), 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as CustomVoiceRecordingMeta[]) : [];
  } catch {
    return [];
  }
}

async function writeManifest(entries: CustomVoiceRecordingMeta[]): Promise<void> {
  await fsp.mkdir(getVaultDir(), { recursive: true });
  await fsp.writeFile(getManifestPath(), JSON.stringify(entries, null, 2), 'utf8');
}

function extensionForMime(mimeType: string): string {
  if (mimeType.includes('wav')) return '.wav';
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return '.mp3';
  if (mimeType.includes('ogg')) return '.ogg';
  if (mimeType.includes('flac')) return '.flac';
  return '.webm';
}

export async function getCustomVoiceStatus(): Promise<CustomVoiceStatus> {
  const recordings = await readManifest();
  const existing = recordings.filter((r) => fs.existsSync(path.join(getVaultDir(), r.fileName)));
  const totalSizeBytes = existing.reduce((sum, r) => sum + r.sizeBytes, 0);

  return {
    storageDir: getVaultDir(),
    localOnly: true,
    trainingStatus: 'not_trained',
    trainingNote:
      'Custom voice adaptation is architected for future local GPU training only. No custom model has been trained or activated; JARVIS Core remains active.',
    fallbackVoiceId: 'jarvis_core',
    recordings: existing,
    totalSizeBytes,
    requirements: [
      'Explicit written consent and ownership/usage rights for every voice recording.',
      'Local-only processing on your Windows 11 workstation (recommended: 8–12 GB VRAM GPU for fine-tuning / Chatterbox / XTTS-class adaptation).',
      'Clean mono 24 kHz+ recordings (no background music, clipping, or copyrighted audio).',
      'Mandatory listening and safety validation before switching away from JARVIS Core.',
    ],
  };
}

export async function saveAuthorizedVoiceRecording(params: {
  label: string;
  mimeType: string;
  audioBase64: string;
  rightsConfirmed: boolean;
  consentStatement: string;
}): Promise<CustomVoiceRecordingMeta> {
  if (!params.rightsConfirmed) {
    throw new Error(
      'Explicit rights and consent confirmation is required before storing any voice sample.',
    );
  }
  const consent = params.consentStatement.trim();
  if (consent.length < 16) {
    throw new Error(
      'Please include a brief consent statement confirming you own or have permission to use this voice.',
    );
  }
  const mime = params.mimeType.trim().toLowerCase().split(';')[0];
  if (!ALLOWED_MIME_TYPES.has(mime)) {
    throw new Error(`Unsupported audio format "${mime}". Use WAV, MP3, WebM, OGG, or FLAC.`);
  }
  const label = params.label.trim().replace(/[^\w\s.,()-]/g, '').slice(0, 64);
  if (!label) {
    throw new Error('A sample label is required.');
  }

  const base64Clean = params.audioBase64.replace(/^data:audio\/[^;]+;base64,/, '');
  const buffer = Buffer.from(base64Clean, 'base64');
  if (buffer.byteLength === 0) {
    throw new Error('Audio sample is empty.');
  }
  if (buffer.byteLength > MAX_RECORDING_BYTES) {
    throw new Error('Audio sample exceeds the 15 MB per-file limit.');
  }

  const id = `cv-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const fileName = `${id}${extensionForMime(mime)}`;
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  await fsp.mkdir(getVaultDir(), { recursive: true });
  await fsp.writeFile(path.join(getVaultDir(), fileName), buffer);

  const meta: CustomVoiceRecordingMeta = {
    id,
    label,
    fileName,
    mimeType: mime,
    sizeBytes: buffer.byteLength,
    consentStatement: consent.slice(0, 400),
    rightsConfirmed: true,
    createdAtIso: new Date().toISOString(),
    sha256,
  };

  const manifest = await readManifest();
  manifest.unshift(meta);
  await writeManifest(manifest);
  return meta;
}

export async function deleteAuthorizedVoiceRecording(id: string): Promise<boolean> {
  const manifest = await readManifest();
  const idx = manifest.findIndex((r) => r.id === id);
  if (idx === -1) return false;
  const [removed] = manifest.splice(idx, 1);
  try {
    await fsp.rm(path.join(getVaultDir(), removed.fileName), { force: true });
  } catch {
    // Ignore missing file
  }
  await writeManifest(manifest);
  return true;
}
