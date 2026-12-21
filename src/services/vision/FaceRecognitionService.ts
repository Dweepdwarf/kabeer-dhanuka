/**
 * Opt-in Encrypted Local Face Recognition Module for VISION.
 *
 * Security & Privacy guarantees:
 *  - Explicit user consent flag is strictly required to enrol any face.
 *  - Biometric landmark descriptors are encrypted locally using Web Crypto API
 *    (AES-GCM 256-bit) before saving to localStorage.
 *  - Raw face templates are NEVER sent to any external AI provider or backend.
 *  - Any profile can be manually inspected (metadata only) or permanently deleted.
 *
 * Honest capability note:
 *  This module computes scale-normalized geometric descriptors from MediaPipe
 *  468-point facial landmarks. It works fully locally without external weights
 *  for opt-in personal convenience matching, but is NOT forensic-grade or
 *  equivalent to dedicated deep-learning ArcFace/FaceNet embeddings.
 */

import type { NormalizedPoint, RecognizedFaceMatch } from '../../types/vision';

export interface StoredFaceProfileMeta {
  profileId: string;
  label: string;
  enrolledAtIso: string;
  sampleCount: number;
  consentConfirmed: boolean;
}

interface EncryptedFaceProfileRecord extends StoredFaceProfileMeta {
  ivB64: string;
  cipherB64: string;
}

const PROFILES_STORAGE_KEY = 'vision.localFaces.encrypted.v1';
const KEY_STORAGE_KEY = 'vision.localFaces.key.v1';

// Stable subset of 20 anatomical facial landmark indices (eyes, brows, nose, mouth, jaw)
const LANDMARK_INDICES = [
  10, 152, 234, 454, // forehead, chin, left/right cheeks
  33, 133, 362, 263, // eye corners
  159, 145, 386, 374, // eyelids
  1, 4, 98, 327, // nose bridge/tip/nostrils
  61, 291, 13, 14, // mouth corners/lips
];

function bytesToB64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
}

function b64ToBytes(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

function getSubtleCrypto(): SubtleCrypto | null {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
      return globalThis.crypto.subtle;
    }
  } catch {
    // ignore
  }
  return null;
}

/**
 * Extracts a compact, translation- and scale-invariant geometric descriptor
 * from MediaPipe face landmarks using inter-ocular distance normalization.
 */
export function extractFaceDescriptor(landmarks: NormalizedPoint[]): number[] | null {
  if (!Array.isArray(landmarks) || landmarks.length < 455) return null;
  const leftOuter = landmarks[33];
  const rightOuter = landmarks[263];
  const nose = landmarks[1];
  if (!leftOuter || !rightOuter || !nose) return null;

  const eyeSpan = Math.hypot(rightOuter.x - leftOuter.x, rightOuter.y - leftOuter.y);
  if (eyeSpan < 0.015) return null;

  const pts = LANDMARK_INDICES.map((idx) => landmarks[idx]);
  if (pts.some((p) => !p)) return null;

  // Normalized pairwise distances to nose tip + key symmetry/proportion ratios
  const vec: number[] = [];
  for (const p of pts) {
    vec.push((p.x - nose.x) / eyeSpan);
    vec.push((p.y - nose.y) / eyeSpan);
    vec.push(((p.z ?? 0) - (nose.z ?? 0)) / eyeSpan);
  }

  // L2 normalize for cosine similarity
  const norm = Math.hypot(...vec);
  if (norm < 1e-6) return null;
  return vec.map((v) => v / norm);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 1e-6 ? Math.max(-1, Math.min(1, dot / denom)) : 0;
}

export class FaceRecognitionService {
  private memoryProfiles = new Map<string, { meta: StoredFaceProfileMeta; descriptor: number[] }>();
  private keyPromise: Promise<CryptoKey | null> | null = null;
  private loaded = false;
  private similarityThreshold = 0.965;

  setThreshold(threshold: number): void {
    this.similarityThreshold = Math.max(0.85, Math.min(0.995, threshold));
  }

  getThreshold(): number {
    return this.similarityThreshold;
  }

  private async getOrCreateKey(): Promise<CryptoKey | null> {
    if (this.keyPromise) return this.keyPromise;
    this.keyPromise = (async () => {
      const subtle = getSubtleCrypto();
      if (!subtle) return null;
      try {
        const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY_STORAGE_KEY) : null;
        if (stored) {
          const raw = b64ToBytes(stored);
          return await subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
        }
        const key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
        const exported = await subtle.exportKey('raw', key);
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(KEY_STORAGE_KEY, bytesToB64(new Uint8Array(exported)));
        }
        return key;
      } catch {
        return null;
      }
    })();
    return this.keyPromise;
  }

  private readRawRecords(): EncryptedFaceProfileRecord[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(PROFILES_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeRawRecords(records: EncryptedFaceProfileRecord[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(records));
    } catch {
      // ignore quota errors
    }
  }

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    const subtle = getSubtleCrypto();
    const key = await this.getOrCreateKey();
    if (!subtle || !key) return;

    const records = this.readRawRecords();
    for (const rec of records) {
      if (!rec.consentConfirmed || !rec.ivB64 || !rec.cipherB64) continue;
      try {
        const iv = b64ToBytes(rec.ivB64);
        const cipher = b64ToBytes(rec.cipherB64);
        const plain = await subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, cipher as BufferSource);
        const descriptor = JSON.parse(new TextDecoder().decode(plain)) as number[];
        if (Array.isArray(descriptor) && descriptor.length > 0) {
          this.memoryProfiles.set(rec.profileId, {
            meta: {
              profileId: rec.profileId,
              label: rec.label,
              enrolledAtIso: rec.enrolledAtIso,
              sampleCount: rec.sampleCount,
              consentConfirmed: true,
            },
            descriptor,
          });
        }
      } catch {
        // Skip unreadable or tampered record cleanly
      }
    }
  }

  listProfiles(): StoredFaceProfileMeta[] {
    return Array.from(this.memoryProfiles.values()).map((entry) => ({ ...entry.meta }));
  }

  async enrollFace(options: {
    label: string;
    landmarks: NormalizedPoint[];
    consentConfirmed: boolean;
  }): Promise<{ ok: true; profile: StoredFaceProfileMeta } | { ok: false; error: string }> {
    if (!options.consentConfirmed) {
      return { ok: false, error: 'Explicit consent is required before enrolling any face profile.' };
    }
    const cleanLabel = options.label.trim().slice(0, 48);
    if (!cleanLabel) {
      return { ok: false, error: 'Please provide a name or label for the face profile.' };
    }
    const descriptor = extractFaceDescriptor(options.landmarks);
    if (!descriptor) {
      return { ok: false, error: 'Face landmarks are incomplete or too small. Face the camera clearly and retry.' };
    }

    const subtle = getSubtleCrypto();
    const key = await this.getOrCreateKey();
    if (!subtle || !key) {
      return { ok: false, error: 'Encrypted local biometric storage (Web Crypto AES-GCM) is unavailable in this browser context.' };
    }

    await this.ensureLoaded();

    const profileId = `facep-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const meta: StoredFaceProfileMeta = {
      profileId,
      label: cleanLabel,
      enrolledAtIso: new Date().toISOString(),
      sampleCount: 1,
      consentConfirmed: true,
    };

    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(JSON.stringify(descriptor));
    const cipherBuf = await subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, encoded);

    const record: EncryptedFaceProfileRecord = {
      ...meta,
      ivB64: bytesToB64(iv),
      cipherB64: bytesToB64(new Uint8Array(cipherBuf)),
    };

    const existing = this.readRawRecords();
    existing.push(record);
    this.writeRawRecords(existing);
    this.memoryProfiles.set(profileId, { meta, descriptor });

    return { ok: true, profile: meta };
  }

  deleteProfile(profileId: string): boolean {
    const existed = this.memoryProfiles.delete(profileId);
    const records = this.readRawRecords().filter((r) => r.profileId !== profileId);
    this.writeRawRecords(records);
    return existed;
  }

  clearAllProfiles(): void {
    this.memoryProfiles.clear();
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(PROFILES_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
  }

  matchFace(faceId: string, landmarks: NormalizedPoint[]): RecognizedFaceMatch {
    const descriptor = extractFaceDescriptor(landmarks);
    if (!descriptor || this.memoryProfiles.size === 0) {
      return {
        faceId,
        isKnown: false,
        profileId: null,
        label: 'Unknown',
        similarity: 0,
        note:
          this.memoryProfiles.size === 0
            ? 'No local encrypted face profiles enrolled.'
            : 'Insufficient landmark clarity for local match.',
      };
    }

    let bestScore = -1;
    let bestProfile: StoredFaceProfileMeta | null = null;
    for (const entry of this.memoryProfiles.values()) {
      const score = cosineSimilarity(descriptor, entry.descriptor);
      if (score > bestScore) {
        bestScore = score;
        bestProfile = entry.meta;
      }
    }

    if (bestProfile && bestScore >= this.similarityThreshold) {
      return {
        faceId,
        isKnown: true,
        profileId: bestProfile.profileId,
        label: bestProfile.label,
        similarity: Number(bestScore.toFixed(4)),
        note: 'Matched locally via encrypted geometric landmarks (never uploaded).',
      };
    }

    return {
      faceId,
      isKnown: false,
      profileId: null,
      label: 'Unknown',
      similarity: Number(Math.max(0, bestScore).toFixed(4)),
      note: 'Below local match threshold.',
    };
  }
}

export const faceRecognitionService = new FaceRecognitionService();
