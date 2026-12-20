import { execFile, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const CREATIVE_ROOT = path.resolve(process.cwd(), '.data', 'creative-projects');

export type AspectRatioPreset = '16:9' | '9:16' | '1:1' | 'original';

export interface MediaAssetRecord {
  id: string;
  filename: string;
  kind: 'video' | 'audio' | 'image' | 'subtitle';
  sizeBytes: number;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  codec: string | null;
  createdAtIso: string;
  source: 'upload' | 'ffmpeg_export' | 'generated_test';
}

export interface CreativeProjectRecord {
  id: string;
  name: string;
  brief: string;
  script: string;
  visualPrompt: string;
  storyboard: string[];
  aspectRatio: AspectRatioPreset;
  assets: MediaAssetRecord[];
  editHistory: Array<{
    id: string;
    operation: string;
    inputAssetId: string | null;
    outputAssetId: string | null;
    summary: string;
    elapsedMs: number;
    createdAtIso: string;
  }>;
  estimatedCostUsd: number;
  version: number;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface FfmpegStatus {
  available: boolean;
  version: string | null;
  ffprobeAvailable: boolean;
}

let cachedFfmpegStatus: FfmpegStatus | null = null;

export function detectFfmpegStatus(): FfmpegStatus {
  if (cachedFfmpegStatus) return cachedFfmpegStatus;
  let available = false;
  let version: string | null = null;
  let ffprobeAvailable = false;
  try {
    const out = execFileSync('ffmpeg', ['-version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    });
    available = true;
    const first = out.split(/\r?\n/)[0] || '';
    const match = first.match(/ffmpeg version\s+([^\s]+)/i);
    version = match ? match[1] : first.slice(0, 40);
  } catch {
    available = false;
  }
  try {
    execFileSync('ffprobe', ['-version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    });
    ffprobeAvailable = true;
  } catch {
    ffprobeAvailable = false;
  }
  cachedFfmpegStatus = { available, version, ffprobeAvailable };
  return cachedFfmpegStatus;
}

function ensureRoot(): void {
  if (!fs.existsSync(CREATIVE_ROOT)) {
    fs.mkdirSync(CREATIVE_ROOT, { recursive: true, mode: 0o700 });
  }
}

function safeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned || cleaned.length > 64) {
    throw new Error('Invalid creative project or asset ID.');
  }
  return cleaned;
}

function safeFilename(raw: string): string {
  const base = path.basename(raw).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!base || base === '.' || base === '..') {
    throw new Error('Invalid filename.');
  }
  return base.slice(0, 96);
}

function getProjectDir(projectId: string): string {
  const id = safeId(projectId);
  const resolved = path.resolve(CREATIVE_ROOT, id);
  if (!resolved.startsWith(CREATIVE_ROOT + path.sep)) {
    throw new Error('Path escape rejected.');
  }
  return resolved;
}

function getProjectMetaPath(projectId: string): string {
  return path.join(getProjectDir(projectId), 'project.json');
}

export function resolveProjectAssetPath(projectId: string, filename: string): string {
  const dir = path.join(getProjectDir(projectId), 'media');
  const safeName = safeFilename(filename);
  const target = path.resolve(dir, safeName);
  if (!target.startsWith(dir + path.sep)) {
    throw new Error('Asset path escape rejected.');
  }
  return target;
}

function saveProjectMeta(project: CreativeProjectRecord): void {
  const dir = getProjectDir(project.id);
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true, mode: 0o700 });
  const tmp = path.join(dir, `project.${crypto.randomBytes(4).toString('hex')}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(project, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, path.join(dir, 'project.json'));
}

export function listCreativeProjects(): CreativeProjectRecord[] {
  ensureRoot();
  const entries = fs.readdirSync(CREATIVE_ROOT, { withFileTypes: true });
  const projects: CreativeProjectRecord[] = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    try {
      const metaPath = getProjectMetaPath(e.name);
      if (fs.existsSync(metaPath)) {
        projects.push(JSON.parse(fs.readFileSync(metaPath, 'utf8')) as CreativeProjectRecord);
      }
    } catch {
      // Skip malformed directory
    }
  }
  return projects.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
}

export function getCreativeProject(projectId: string): CreativeProjectRecord | null {
  try {
    const metaPath = getProjectMetaPath(projectId);
    if (!fs.existsSync(metaPath)) return null;
    return JSON.parse(fs.readFileSync(metaPath, 'utf8')) as CreativeProjectRecord;
  } catch {
    return null;
  }
}

export function createCreativeProject(input: {
  name: string;
  brief?: string;
  script?: string;
  visualPrompt?: string;
  storyboard?: string[];
  aspectRatio?: AspectRatioPreset;
}): CreativeProjectRecord {
  ensureRoot();
  const now = new Date().toISOString();
  const id = `cp_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const project: CreativeProjectRecord = {
    id,
    name: input.name.trim().slice(0, 120) || 'Untitled Creative Project',
    brief: (input.brief ?? '').trim().slice(0, 4000),
    script: (input.script ?? '').trim().slice(0, 12000),
    visualPrompt: (input.visualPrompt ?? '').trim().slice(0, 4000),
    storyboard: Array.isArray(input.storyboard)
      ? input.storyboard.map((s) => String(s).trim().slice(0, 400)).filter(Boolean).slice(0, 30)
      : [],
    aspectRatio: input.aspectRatio ?? '16:9',
    assets: [],
    editHistory: [],
    estimatedCostUsd: 0,
    version: 1,
    createdAtIso: now,
    updatedAtIso: now,
  };
  saveProjectMeta(project);
  return project;
}

export function updateCreativeProject(
  projectId: string,
  patch: Partial<Pick<CreativeProjectRecord, 'name' | 'brief' | 'script' | 'visualPrompt' | 'storyboard' | 'aspectRatio'>>,
): CreativeProjectRecord | null {
  const existing = getCreativeProject(projectId);
  if (!existing) return null;
  const updated: CreativeProjectRecord = {
    ...existing,
    name: typeof patch.name === 'string' && patch.name.trim() ? patch.name.trim().slice(0, 120) : existing.name,
    brief: typeof patch.brief === 'string' ? patch.brief.slice(0, 4000) : existing.brief,
    script: typeof patch.script === 'string' ? patch.script.slice(0, 12000) : existing.script,
    visualPrompt: typeof patch.visualPrompt === 'string' ? patch.visualPrompt.slice(0, 4000) : existing.visualPrompt,
    storyboard: Array.isArray(patch.storyboard)
      ? patch.storyboard.map((s) => String(s).trim().slice(0, 400)).filter(Boolean).slice(0, 30)
      : existing.storyboard,
    aspectRatio:
      patch.aspectRatio && ['16:9', '9:16', '1:1', 'original'].includes(patch.aspectRatio)
        ? patch.aspectRatio
        : existing.aspectRatio,
    version: existing.version + 1,
    updatedAtIso: new Date().toISOString(),
  };
  saveProjectMeta(updated);
  return updated;
}

export async function probeMediaFile(filePath: string): Promise<{
  sizeBytes: number;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  codec: string | null;
}> {
  const stat = fs.statSync(filePath);
  const status = detectFfmpegStatus();
  if (!status.ffprobeAvailable) {
    return { sizeBytes: stat.size, durationSec: null, width: null, height: null, codec: null };
  }
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
      { timeout: 10_000 },
    );
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number }>;
    };
    const videoStream = parsed.streams?.find((s) => s.codec_type === 'video');
    const audioStream = parsed.streams?.find((s) => s.codec_type === 'audio');
    const dur = parsed.format?.duration ? Number(parsed.format.duration) : NaN;
    return {
      sizeBytes: stat.size,
      durationSec: Number.isFinite(dur) ? Number(dur.toFixed(2)) : null,
      width: videoStream?.width ?? null,
      height: videoStream?.height ?? null,
      codec: videoStream?.codec_name ?? audioStream?.codec_name ?? null,
    };
  } catch {
    return { sizeBytes: stat.size, durationSec: null, width: null, height: null, codec: null };
  }
}

export async function saveUploadedProjectAsset(
  projectId: string,
  input: { filename: string; dataBase64: string; kind: 'video' | 'audio' | 'image' | 'subtitle' },
): Promise<MediaAssetRecord> {
  const project = getCreativeProject(projectId);
  if (!project) throw new Error('Creative project not found.');

  const cleanExt = path.extname(input.filename).toLowerCase().replace(/[^a-z0-9.]/g, '');
  const allowedExt = new Set(['.mp4', '.webm', '.mov', '.mkv', '.mp3', '.wav', '.m4a', '.ogg', '.png', '.jpg', '.jpeg', '.webp', '.srt']);
  if (!allowedExt.has(cleanExt)) {
    throw new Error(`Unsupported file extension "${cleanExt || 'none'}".`);
  }

  const rawBuf = Buffer.from(input.dataBase64, 'base64');
  if (rawBuf.length === 0 || rawBuf.length > 25 * 1024 * 1024) {
    throw new Error('Asset must be between 1 byte and 25 MB.');
  }

  const id = `asset_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  const storedName = safeFilename(`${id}${cleanExt}`);
  const outPath = resolveProjectAssetPath(projectId, storedName);
  fs.mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(outPath, rawBuf);

  const meta = await probeMediaFile(outPath);
  const record: MediaAssetRecord = {
    id,
    filename: storedName,
    kind: input.kind,
    sizeBytes: meta.sizeBytes,
    durationSec: meta.durationSec,
    width: meta.width,
    height: meta.height,
    codec: meta.codec,
    createdAtIso: new Date().toISOString(),
    source: 'upload',
  };

  project.assets.push(record);
  project.version += 1;
  project.updatedAtIso = record.createdAtIso;
  saveProjectMeta(project);
  return record;
}

export async function generateSampleMediaClip(
  projectId: string,
  options?: { durationSec?: number; width?: number; height?: number },
): Promise<MediaAssetRecord> {
  const project = getCreativeProject(projectId);
  if (!project) throw new Error('Creative project not found.');
  const ff = detectFfmpegStatus();
  if (!ff.available) throw new Error('FFmpeg is not installed on this host.');

  const durationSec = Math.max(1, Math.min(10, Math.round(options?.durationSec ?? 3)));
  const width = Math.max(320, Math.min(1920, Math.round(options?.width ?? 640)));
  const height = Math.max(240, Math.min(1080, Math.round(options?.height ?? 360)));

  const id = `sample_${Date.now().toString(36)}`;
  const storedName = safeFilename(`${id}.mp4`);
  const outPath = resolveProjectAssetPath(projectId, storedName);
  fs.mkdirSync(path.dirname(outPath), { recursive: true, mode: 0o700 });

  const start = Date.now();
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=24`,
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
      '-t', String(durationSec),
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
      '-c:a', 'aac', '-b:a', '96k', '-shortest',
      outPath,
    ],
    { timeout: 30_000 },
  );

  const meta = await probeMediaFile(outPath);
  const record: MediaAssetRecord = {
    id,
    filename: storedName,
    kind: 'video',
    sizeBytes: meta.sizeBytes,
    durationSec: meta.durationSec,
    width: meta.width,
    height: meta.height,
    codec: meta.codec,
    createdAtIso: new Date().toISOString(),
    source: 'generated_test',
  };
  project.assets.push(record);
  project.editHistory.unshift({
    id: `ed_${Date.now().toString(36)}`,
    operation: 'generate_test_clip',
    inputAssetId: null,
    outputAssetId: record.id,
    summary: `Generated ${durationSec}s ${width}x${height} FFmpeg test clip (verified ${meta.sizeBytes} bytes).`,
    elapsedMs: Date.now() - start,
    createdAtIso: record.createdAtIso,
  });
  project.version += 1;
  project.updatedAtIso = record.createdAtIso;
  saveProjectMeta(project);
  return record;
}

export type FfmpegEditOperation =
  | { type: 'trim'; inputAssetId: string; startSec: number; durationSec: number }
  | { type: 'reframe'; inputAssetId: string; aspectRatio: '16:9' | '9:16' | '1:1' }
  | { type: 'normalize_audio'; inputAssetId: string }
  | { type: 'compress'; inputAssetId: string; crf?: number }
  | { type: 'extract_audio'; inputAssetId: string }
  | { type: 'concat'; inputAssetIds: string[] };

export async function runFfmpegEdit(
  projectId: string,
  op: FfmpegEditOperation,
): Promise<{ asset: MediaAssetRecord; elapsedMs: number; summary: string }> {
  const project = getCreativeProject(projectId);
  if (!project) throw new Error('Creative project not found.');
  const ff = detectFfmpegStatus();
  if (!ff.available) throw new Error('FFmpeg is not installed on this host.');

  const start = Date.now();
  const outId = `exp_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
  let outExt = '.mp4';
  let outKind: MediaAssetRecord['kind'] = 'video';
  let args: string[] = [];
  let summary = '';
  let primaryInputId: string | null = null;

  if (op.type === 'concat') {
    if (!Array.isArray(op.inputAssetIds) || op.inputAssetIds.length < 2) {
      throw new Error('Concat requires at least two video assets.');
    }
    const listFile = resolveProjectAssetPath(projectId, `${outId}_list.txt`);
    const lines: string[] = [];
    for (const aid of op.inputAssetIds.slice(0, 10)) {
      const a = project.assets.find((x) => x.id === aid);
      if (!a) throw new Error(`Asset "${aid}" not found in project.`);
      const p = resolveProjectAssetPath(projectId, a.filename);
      lines.push(`file '${p.replace(/'/g, "'\\''")}'`);
    }
    fs.writeFileSync(listFile, lines.join('\n'), 'utf8');
    const outPath = resolveProjectAssetPath(projectId, `${outId}.mp4`);
    try {
      await execFileAsync(
        'ffmpeg',
        ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-preset', 'veryfast', outPath],
        { timeout: 60_000 },
      );
    } finally {
      if (fs.existsSync(listFile)) fs.unlinkSync(listFile);
    }
    const meta = await probeMediaFile(outPath);
    if (meta.sizeBytes <= 0) throw new Error('FFmpeg produced an empty output file.');
    const record: MediaAssetRecord = {
      id: outId,
      filename: `${outId}.mp4`,
      kind: 'video',
      sizeBytes: meta.sizeBytes,
      durationSec: meta.durationSec,
      width: meta.width,
      height: meta.height,
      codec: meta.codec,
      createdAtIso: new Date().toISOString(),
      source: 'ffmpeg_export',
    };
    const elapsedMs = Date.now() - start;
    summary = `Concatenated ${op.inputAssetIds.length} clips → ${meta.durationSec ?? '?'}s (${Math.round(meta.sizeBytes / 1024)} KB).`;
    project.assets.push(record);
    project.editHistory.unshift({
      id: `ed_${Date.now().toString(36)}`,
      operation: 'concat',
      inputAssetId: op.inputAssetIds[0] ?? null,
      outputAssetId: record.id,
      summary,
      elapsedMs,
      createdAtIso: record.createdAtIso,
    });
    project.version += 1;
    project.updatedAtIso = record.createdAtIso;
    saveProjectMeta(project);
    return { asset: record, elapsedMs, summary };
  }

  primaryInputId = op.inputAssetId;
  const inputAsset = project.assets.find((a) => a.id === op.inputAssetId);
  if (!inputAsset) throw new Error('Source asset not found in project.');
  const inputPath = resolveProjectAssetPath(projectId, inputAsset.filename);
  if (!fs.existsSync(inputPath)) throw new Error('Source media file is missing on disk.');

  if (op.type === 'trim') {
    const startSec = Math.max(0, Number(op.startSec) || 0);
    const durSec = Math.max(0.5, Math.min(300, Number(op.durationSec) || 5));
    const outPath = resolveProjectAssetPath(projectId, `${outId}.mp4`);
    args = ['-y', '-ss', String(startSec), '-i', inputPath, '-t', String(durSec), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-preset', 'veryfast', outPath];
    summary = `Trimmed clip from ${startSec}s for ${durSec}s`;
  } else if (op.type === 'reframe') {
    const filter =
      op.aspectRatio === '9:16'
        ? 'scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280'
        : op.aspectRatio === '1:1'
          ? 'scale=720:720:force_original_aspect_ratio=increase,crop=720:720'
          : 'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720';
    const outPath = resolveProjectAssetPath(projectId, `${outId}.mp4`);
    args = ['-y', '-i', inputPath, '-vf', filter, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-preset', 'veryfast', outPath];
    summary = `Reframed video to ${op.aspectRatio}`;
  } else if (op.type === 'normalize_audio') {
    outExt = inputAsset.kind === 'audio' ? '.mp3' : '.mp4';
    outKind = inputAsset.kind === 'audio' ? 'audio' : 'video';
    const outPath = resolveProjectAssetPath(projectId, `${outId}${outExt}`);
    args =
      outKind === 'audio'
        ? ['-y', '-i', inputPath, '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-c:a', 'libmp3lame', '-b:a', '128k', outPath]
        : ['-y', '-i', inputPath, '-c:v', 'copy', '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-c:a', 'aac', '-b:a', '128k', outPath];
    summary = 'Normalized loudness (-16 LUFS)';
  } else if (op.type === 'compress') {
    const crf = Math.max(20, Math.min(36, Math.round(op.crf ?? 28)));
    const outPath = resolveProjectAssetPath(projectId, `${outId}.mp4`);
    args = ['-y', '-i', inputPath, '-c:v', 'libx264', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-preset', 'veryfast', outPath];
    summary = `Compressed video (H.264 CRF ${crf})`;
  } else if (op.type === 'extract_audio') {
    outExt = '.mp3';
    outKind = 'audio';
    const outPath = resolveProjectAssetPath(projectId, `${outId}.mp3`);
    args = ['-y', '-i', inputPath, '-vn', '-c:a', 'libmp3lame', '-b:a', '128k', outPath];
    summary = 'Extracted audio track (MP3 128 kbps)';
  }

  const outPath = resolveProjectAssetPath(projectId, `${outId}${outExt}`);
  await execFileAsync('ffmpeg', args, { timeout: 60_000 });
  const meta = await probeMediaFile(outPath);
  if (meta.sizeBytes <= 0) throw new Error('FFmpeg produced an empty output file.');

  const record: MediaAssetRecord = {
    id: outId,
    filename: `${outId}${outExt}`,
    kind: outKind,
    sizeBytes: meta.sizeBytes,
    durationSec: meta.durationSec,
    width: meta.width,
    height: meta.height,
    codec: meta.codec,
    createdAtIso: new Date().toISOString(),
    source: 'ffmpeg_export',
  };
  const elapsedMs = Date.now() - start;
  const fullSummary = `${summary} → verified ${meta.durationSec ?? '?'}s (${Math.round(meta.sizeBytes / 1024)} KB, ${meta.codec ?? 'unknown'}).`;
  project.assets.push(record);
  project.editHistory.unshift({
    id: `ed_${Date.now().toString(36)}`,
    operation: op.type,
    inputAssetId: primaryInputId,
    outputAssetId: record.id,
    summary: fullSummary,
    elapsedMs,
    createdAtIso: record.createdAtIso,
  });
  project.version += 1;
  project.updatedAtIso = record.createdAtIso;
  saveProjectMeta(project);
  return { asset: record, elapsedMs, summary: fullSummary };
}
